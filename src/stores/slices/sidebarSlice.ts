import { findKnownFolderByPath, normalizeFolderKey } from "../../lib/folderPrefs";
import { getParentPath, getTabTitle } from "../../lib/format";
import { api } from "../../lib/tauri";
import { joinChildPath, remapPathRecords } from "../storeHelpers";
import type { AppSlice, AppState } from "../types";

let drivesRefreshInFlight: Promise<void> | null = null;

export type SidebarSlice = Pick<
  AppState,
  | "customPinned"
  | "hiddenKnownIds"
  | "recentEnabled"
  | "recentLimit"
  | "recentPaths"
  | "knownFolders"
  | "drives"
  | "wslDistros"
  | "networkEntries"
  | "loadSystemSidebar"
  | "refreshDrives"
  | "pinFolder"
  | "unpinFolder"
  | "setRecentEnabled"
  | "setRecentLimit"
  | "removeRecentPath"
  | "clearRecentPaths"
  | "pruneDeletedPaths"
  | "remapMovedPaths"
  | "remapRenamedPath"
>;

export const createSidebarSlice: AppSlice<SidebarSlice> = (set, get) => ({
  customPinned: [],
  hiddenKnownIds: [],
  recentEnabled: true,
  recentLimit: 10,
  recentPaths: [],
  knownFolders: [],
  drives: [],
  wslDistros: [],
  networkEntries: [],

  setRecentEnabled: (recentEnabled) => set({ recentEnabled }),
  setRecentLimit: (limit) =>
    set((s) => {
      const clamped = Math.max(1, Math.min(50, Math.round(limit)));
      return {
        recentLimit: clamped,
        recentPaths: s.recentPaths.slice(0, clamped),
      };
    }),
  removeRecentPath: (path) =>
    set((s) => ({
      recentPaths: s.recentPaths.filter(
        (p) => p.toLowerCase() !== path.toLowerCase()
      ),
    })),
  clearRecentPaths: () => set({ recentPaths: [] }),

  loadSystemSidebar: async () => {
    // Load fast registry/known folders independently from drive & network probing so slow disks never block sidebar rendering
    void api
      .getKnownFolders()
      .then((knownFolders) =>
        set((s) => {
          const visibleKnownKeys = new Set(
            knownFolders
              .filter((kf) => !s.hiddenKnownIds.includes(kf.id))
              .map((kf) => normalizeFolderKey(kf.path))
          );
          const filteredCustom = s.customPinned.filter(
            (cp) => !visibleKnownKeys.has(normalizeFolderKey(cp.path))
          );
          return filteredCustom.length === s.customPinned.length
            ? { knownFolders }
            : { knownFolders, customPinned: filteredCustom };
        })
      )
      .catch(() => {});
    void api.getWslDistros().then((wslDistros) => set({ wslDistros })).catch(() => {});
    void get().refreshDrives();
    void get().loadAvailableTerminals();

    void get().refreshPane("left");
    void get().refreshPane("right");
  },

  refreshDrives: () => {
    if (drivesRefreshInFlight) {
      return drivesRefreshInFlight;
    }
    drivesRefreshInFlight = Promise.allSettled([
      api.getDrives(),
      api.getNetworkLocations(),
    ])
      .then(([drivesRes, netRes]) => {
        const partial: Partial<AppState> = {};
        if (drivesRes.status === "fulfilled") {
          partial.drives = drivesRes.value;
        }
        if (netRes.status === "fulfilled") {
          partial.networkEntries = netRes.value;
        }
        if (partial.drives || partial.networkEntries) {
          set(partial);
        }
      })
      .finally(() => {
        drivesRefreshInFlight = null;
      });
    return drivesRefreshInFlight;
  },

  pinFolder: (name, path) => {
    const state = get();
    const key = normalizeFolderKey(path);
    if (!key) return false;

    const known = findKnownFolderByPath(path, state.knownFolders);
    if (known) {
      if (state.hiddenKnownIds.includes(known.id)) {
        set((s) => ({
          hiddenKnownIds: s.hiddenKnownIds.filter((id) => id !== known.id),
          customPinned: s.customPinned.filter(
            (cp) => normalizeFolderKey(cp.path) !== key
          ),
        }));
        return true;
      }
      return false;
    }

    const exists = state.customPinned.some(
      (p) => normalizeFolderKey(p.path) === key
    );
    if (exists) return false;
    set((s) => ({
      customPinned: [
        ...s.customPinned,
        {
          id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name,
          path,
        },
      ],
    }));
    return true;
  },

  unpinFolder: (path) => {
    const key = normalizeFolderKey(path);
    if (!key) return;
    set((s) => {
      const known = findKnownFolderByPath(path, s.knownFolders);
      const nextHidden =
        known && !s.hiddenKnownIds.includes(known.id)
          ? [...s.hiddenKnownIds, known.id]
          : s.hiddenKnownIds;
      const nextCustom = s.customPinned.filter(
        (p) => normalizeFolderKey(p.path) !== key
      );
      return {
        hiddenKnownIds: nextHidden,
        customPinned: nextCustom,
      };
    });
  },

  pruneDeletedPaths: (deletedPaths) => {
    const delPrefixes = deletedPaths
      .map((p) => normalizeFolderKey(p))
      .filter(Boolean)
      .map((k) => ({
        exact: k,
        prefix: k.endsWith("\\") ? k : `${k}\\`,
      }));
    if (delPrefixes.length === 0) return;
    const isDeleted = (p: string): boolean => {
      const k = normalizeFolderKey(p);
      if (!k) return false;
      return delPrefixes.some(
        (d) => k === d.exact || k.startsWith(d.prefix)
      );
    };
    set((s) => ({
      recentPaths: s.recentPaths.filter((rp) => !isDeleted(rp)),
      customPinned: s.customPinned.filter((cp) => !isDeleted(cp.path)),
      folderPrefs: Object.fromEntries(
        Object.entries(s.folderPrefs).filter(([k]) => !isDeleted(k))
      ),
    }));
  },

  remapMovedPaths: (sources, destDir) => {
    const mappings = sources
      .map((src) => {
        const oldKey = normalizeFolderKey(src);
        const name = getTabTitle(src);
        if (!oldKey || !name) return null;
        return {
          oldKey,
          newPath: joinChildPath(destDir, name),
        };
      })
      .filter(
        (m): m is { oldKey: string; newPath: string } => m !== null
      );
    if (mappings.length === 0) return;
    set((s) =>
      remapPathRecords(
        s.recentPaths,
        s.customPinned,
        s.folderPrefs,
        mappings
      )
    );
  },

  remapRenamedPath: (oldPath, newName) => {
    const oldKey = normalizeFolderKey(oldPath);
    const parent = getParentPath(oldPath);
    if (!oldKey || !parent || !newName) return;
    const newPath = joinChildPath(parent, newName);
    set((s) =>
      remapPathRecords(s.recentPaths, s.customPinned, s.folderPrefs, [
        { oldKey, newPath, renamedTitle: newName },
      ])
    );
  },
});
