import type { Translations } from "../i18n/en";
import {
  VIRTUAL_HOME,
  VIRTUAL_RECYCLE_BIN,
  type ProviderCapabilities,
  type ProviderInfo,
} from "../types";

export interface BreadcrumbSegment {
  label: string;
  path: string;
}

export interface FrontendDirectoryProvider {
  readonly id: string;
  readonly schemes: readonly string[];
  readonly capabilities: ProviderCapabilities;
  readonly isBuiltin: boolean;
  handles: (path: string) => boolean;
  normalizeKey: (path: string) => string;
  getTabTitle: (path: string, t?: Translations) => string;
  getParentPath: (path: string) => string | null;
  getBreadcrumbSegments: (path: string, t?: Translations) => BreadcrumbSegment[];
}

export const NO_CAPABILITIES: ProviderCapabilities = {
  list: false,
  watch: false,
  readFile: false,
  write: false,
  rename: false,
  delete: false,
  trash: false,
  properties: false,
  openTerminal: false,
  nativeContextMenu: false,
  openExternal: false,
};

export const LOCAL_FS_CAPABILITIES: ProviderCapabilities = {
  list: true,
  watch: true,
  readFile: true,
  write: true,
  rename: true,
  delete: true,
  trash: true,
  properties: true,
  openTerminal: true,
  nativeContextMenu: true,
  openExternal: true,
};

const RESERVED_SCHEMES = new Set([
  "swiftpane",
  "file",
  "swifticon",
  "swiftthumb",
  "swiftfile",
  "http",
  "https",
]);

const VALID_SCHEME_RE = /^[a-z][a-z0-9+.-]*$/;

export function extractUriScheme(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.startsWith("\\\\") || /^[A-Za-z]:/.test(trimmed)) {
    return null;
  }
  const idx = trimmed.indexOf("://");
  if (idx <= 0) return null;
  const candidate = trimmed.slice(0, idx).toLowerCase();
  return VALID_SCHEME_RE.test(candidate) ? candidate : null;
}

export function isReservedProviderScheme(scheme: string): boolean {
  return RESERVED_SCHEMES.has(scheme.trim().toLowerCase());
}

function toLocalWindowsPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.toLowerCase().startsWith("file://")) {
    let rest = trimmed.slice(7);
    try {
      rest = decodeURIComponent(rest);
    } catch {
      // Keep raw string when URI percent-encoding is malformed
    }
    if (/^localhost[\\/]/i.test(rest)) {
      return rest.slice("localhost/".length).replace(/\//g, "\\");
    }
    if (rest.startsWith("/")) {
      return rest.replace(/^\/+/, "").replace(/\//g, "\\");
    }
    return `\\\\${rest.replace(/^[\\/]+/, "").replace(/\//g, "\\")}`;
  }
  return trimmed.replace(/\//g, "\\");
}

function normalizeLocalKey(rawPath: string): string {
  let s = toLocalWindowsPath(rawPath);
  if (!s) return "";
  if (s.startsWith("\\\\")) {
    s = `\\\\${s.slice(2).replace(/\\+/g, "\\")}`;
    while (s.endsWith("\\") && s.length > 2) {
      s = s.slice(0, -1);
    }
  } else {
    s = s.replace(/\\+/g, "\\");
    if (/^[A-Za-z]:$/.test(s)) {
      s = `${s}\\`;
    }
    while (s.endsWith("\\") && s.length > 3) {
      s = s.slice(0, -1);
    }
  }
  return s.toLowerCase();
}

const builtinVirtualProvider: FrontendDirectoryProvider = {
  id: "builtin.virtual",
  schemes: ["swiftpane"],
  capabilities: NO_CAPABILITIES,
  isBuiltin: true,
  handles: (path) => {
    const trimmed = path.trim();
    return !trimmed || extractUriScheme(trimmed) === "swiftpane";
  },
  normalizeKey: () => "",
  getTabTitle: (path, t) => {
    if (path === VIRTUAL_HOME) return t?.sidebar.home ?? "Home";
    if (path === VIRTUAL_RECYCLE_BIN) return t?.sidebar.recycleBin ?? "Recycle Bin";
    return path;
  },
  getParentPath: () => null,
  getBreadcrumbSegments: (path, t) => {
    if (path === VIRTUAL_HOME) {
      return [{ label: t?.sidebar.home ?? "Home", path: VIRTUAL_HOME }];
    }
    if (path === VIRTUAL_RECYCLE_BIN) {
      return [
        { label: t?.sidebar.recycleBin ?? "Recycle Bin", path: VIRTUAL_RECYCLE_BIN },
      ];
    }
    return [];
  },
};

const localDirectoryProvider: FrontendDirectoryProvider = {
  id: "local",
  schemes: ["file"],
  capabilities: LOCAL_FS_CAPABILITIES,
  isBuiltin: true,
  handles: (path) => {
    const trimmed = path.trim();
    if (!trimmed) return false;
    const scheme = extractUriScheme(trimmed);
    return scheme === null || scheme === "file";
  },
  normalizeKey: normalizeLocalKey,
  getTabTitle: (path) => {
    const localPath = toLocalWindowsPath(path);
    const trimmed = localPath.replace(/[\\/]+$/, "");
    if (!trimmed) return localPath;
    if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}\\`;
    const parts = trimmed.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || trimmed;
  },
  getParentPath: (path) => {
    const normalized = toLocalWindowsPath(path);
    if (!normalized) return null;
    if (normalized.startsWith("\\\\")) {
      const trimmed = normalized.replace(/\\+$/, "");
      const parts = trimmed.slice(2).split("\\").filter(Boolean);
      if (parts.length <= 2) return null; // \\host\share root
      return "\\\\" + parts.slice(0, -1).join("\\");
    }
    if (/^[A-Za-z]:\\?$/.test(normalized)) {
      return null;
    }
    const trimmed = normalized.replace(/\\+$/, "");
    const idx = trimmed.lastIndexOf("\\");
    if (idx <= 2 && trimmed[1] === ":") {
      return trimmed.slice(0, 3);
    }
    if (idx > 0) {
      return trimmed.slice(0, idx);
    }
    return null;
  },
  getBreadcrumbSegments: (path) => {
    const normalized = toLocalWindowsPath(path).replace(/\\+$/, "");
    if (!normalized) return [];
    if (normalized.startsWith("\\\\")) {
      const parts = normalized.slice(2).split("\\").filter(Boolean);
      if (parts.length === 0) return [];
      const segments: BreadcrumbSegment[] = [];
      for (let i = 0; i < parts.length; i++) {
        if (i === 0 && parts.length >= 2) {
          continue;
        }
        const label = i === 1 ? `\\\\${parts[0]}\\${parts[1]}` : parts[i];
        segments.push({
          label,
          path: "\\\\" + parts.slice(0, i + 1).join("\\"),
        });
      }
      return segments;
    }

    const parts = normalized.split("\\").filter(Boolean);
    if (parts.length === 0) return [];
    const segments: BreadcrumbSegment[] = [];
    for (let i = 0; i < parts.length; i++) {
      if (i === 0 && /^[A-Za-z]:$/.test(parts[0])) {
        segments.push({ label: `${parts[0]}\\`, path: `${parts[0]}\\` });
      } else {
        const joined = parts.slice(0, i + 1).join("\\");
        segments.push({ label: parts[i], path: joined });
      }
    }
    return segments;
  },
};

function parseCustomUriParts(rawPath: string): { scheme: string; parts: string[] } | null {
  const scheme = extractUriScheme(rawPath);
  if (!scheme) return null;
  const idx = rawPath.trim().indexOf("://");
  const rest = rawPath
    .trim()
    .slice(idx + 3)
    .replace(/\\/g, "/");
  const parts = rest.split("/").filter(Boolean);
  return { scheme, parts };
}

export function createUriDirectoryProvider(info: ProviderInfo): FrontendDirectoryProvider {
  const normalizedSchemes = info.schemes.map((s) => s.trim().toLowerCase());
  const schemeSet = new Set(normalizedSchemes);

  return {
    id: info.id,
    schemes: normalizedSchemes,
    capabilities: info.capabilities,
    isBuiltin: info.isBuiltin,
    handles: (path) => {
      const scheme = extractUriScheme(path);
      return scheme !== null && schemeSet.has(scheme);
    },
    normalizeKey: (path) => {
      const parsed = parseCustomUriParts(path);
      if (!parsed) return "";
      return `${parsed.scheme}://${parsed.parts.join("/")}`.toLowerCase();
    },
    getTabTitle: (path) => {
      const parsed = parseCustomUriParts(path);
      if (!parsed) return path;
      if (parsed.parts.length <= 1) {
        return `${parsed.scheme}://${parsed.parts[0] ?? ""}`;
      }
      return parsed.parts[parsed.parts.length - 1];
    },
    getParentPath: (path) => {
      const parsed = parseCustomUriParts(path);
      if (!parsed || parsed.parts.length <= 1) return null;
      return `${parsed.scheme}://${parsed.parts.slice(0, -1).join("/")}`;
    },
    getBreadcrumbSegments: (path) => {
      const parsed = parseCustomUriParts(path);
      if (!parsed || parsed.parts.length === 0) return [];
      const segments: BreadcrumbSegment[] = [];
      for (let i = 0; i < parsed.parts.length; i++) {
        const prefix = parsed.parts.slice(0, i + 1).join("/");
        const full = `${parsed.scheme}://${prefix}`;
        segments.push({
          label: i === 0 ? `${parsed.scheme}://${parsed.parts[0]}` : parsed.parts[i],
          path: full,
        });
      }
      return segments;
    },
  };
}

export function buildArchiveUri(localZipPath: string, innerPath = ""): string {
  const localNorm = toLocalWindowsPath(localZipPath)
    .replace(/\\/g, "/")
    .replace(/\/+$/, "");
  const archivePart = /^[A-Za-z]:$/.test(localNorm) ? `${localNorm}/` : localNorm;
  const cleanInner = innerPath
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  return cleanInner
    ? `archive://${archivePart}!/${cleanInner}`
    : `archive://${archivePart}`;
}

export function parseArchiveUriParts(
  rawPath: string
): { archivePath: string; innerParts: string[] } | null {
  if (extractUriScheme(rawPath) !== "archive") return null;
  const trimmed = rawPath.trim();
  const body = trimmed.slice(trimmed.indexOf("://") + 3);
  const sepIdx = body.indexOf("!/");
  const rawArchive = sepIdx >= 0 ? body.slice(0, sepIdx) : body;
  const rawInner = sepIdx >= 0 ? body.slice(sepIdx + 2) : "";

  let decodedArchive = rawArchive.trim();
  let decodedInner = rawInner;
  try {
    decodedArchive = decodeURIComponent(decodedArchive);
  } catch {
    // Keep raw value on malformed URI encoding
  }
  try {
    decodedInner = decodeURIComponent(decodedInner);
  } catch {
    // Keep raw value on malformed URI encoding
  }

  const strippedArchive = decodedArchive.startsWith("/")
    ? decodedArchive.replace(/^\/+/, "")
    : decodedArchive;
  const archivePath = toLocalWindowsPath(strippedArchive);
  if (!archivePath) return null;

  const innerParts = decodedInner
    .replace(/\\/g, "/")
    .split("/")
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..");
  return { archivePath, innerParts };
}

const archiveDirectoryProvider: FrontendDirectoryProvider = {
  id: "builtin.archive",
  schemes: ["archive"],
  capabilities: {
    ...NO_CAPABILITIES,
    list: true,
    readFile: true,
  },
  isBuiltin: true,
  handles: (path) => extractUriScheme(path) === "archive",
  normalizeKey: (path) => {
    const parsed = parseArchiveUriParts(path);
    if (!parsed) return "";
    return buildArchiveUri(parsed.archivePath, parsed.innerParts.join("/")).toLowerCase();
  },
  getTabTitle: (path) => {
    const parsed = parseArchiveUriParts(path);
    if (!parsed) return path;
    if (parsed.innerParts.length > 0) {
      return parsed.innerParts[parsed.innerParts.length - 1];
    }
    return localDirectoryProvider.getTabTitle(parsed.archivePath);
  },
  getParentPath: (path) => {
    const parsed = parseArchiveUriParts(path);
    if (!parsed) return null;
    if (parsed.innerParts.length > 1) {
      return buildArchiveUri(
        parsed.archivePath,
        parsed.innerParts.slice(0, -1).join("/")
      );
    }
    if (parsed.innerParts.length === 1) {
      return buildArchiveUri(parsed.archivePath);
    }
    return localDirectoryProvider.getParentPath(parsed.archivePath);
  },
  getBreadcrumbSegments: (path) => {
    const parsed = parseArchiveUriParts(path);
    if (!parsed) return [];
    const localSegs = localDirectoryProvider.getBreadcrumbSegments(parsed.archivePath);
    const segments: BreadcrumbSegment[] = localSegs.map((seg, idx) =>
      idx === localSegs.length - 1
        ? { label: seg.label, path: buildArchiveUri(parsed.archivePath) }
        : seg
    );
    for (let i = 0; i < parsed.innerParts.length; i++) {
      segments.push({
        label: parsed.innerParts[i],
        path: buildArchiveUri(
          parsed.archivePath,
          parsed.innerParts.slice(0, i + 1).join("/")
        ),
      });
    }
    return segments;
  },
};

const providers: FrontendDirectoryProvider[] = [
  builtinVirtualProvider,
  archiveDirectoryProvider,
  localDirectoryProvider,
];

export function syncBackendDirectoryProviders(infos: ProviderInfo[]): void {
  for (let i = providers.length - 1; i >= 0; i--) {
    if (!providers[i].isBuiltin) {
      providers.splice(i, 1);
    }
  }
  const seenIds = new Set<string>();
  for (const info of infos) {
    if (info.isBuiltin) continue;
    const idKey = info.id.trim().toLowerCase();
    if (!idKey || seenIds.has(idKey)) continue;
    seenIds.add(idKey);
    try {
      registerDirectoryProvider(createUriDirectoryProvider(info));
    } catch {
      // Ignore conflicting or invalid backend provider registrations
    }
  }
}

export function registerDirectoryProvider(provider: FrontendDirectoryProvider): () => void {
  const id = provider.id.trim();
  if (!id) {
    throw new Error("Directory provider id cannot be empty");
  }
  if (provider.schemes.length === 0) {
    throw new Error(`Directory provider '${id}' must declare at least one scheme`);
  }

  const normalizedSchemes: string[] = [];
  for (const rawScheme of provider.schemes) {
    const scheme = rawScheme.trim().toLowerCase();
    if (!VALID_SCHEME_RE.test(scheme)) {
      throw new Error(`Invalid URI scheme '${rawScheme}' in provider '${id}'`);
    }
    if (isReservedProviderScheme(scheme)) {
      throw new Error(`URI scheme '${scheme}' is reserved`);
    }
    normalizedSchemes.push(scheme);
  }

  for (const existing of providers) {
    if (existing.id.toLowerCase() === id.toLowerCase()) {
      throw new Error(`Directory provider '${id}' is already registered`);
    }
    for (const scheme of normalizedSchemes) {
      if (existing.schemes.some((es) => es.toLowerCase() === scheme)) {
        throw new Error(
          `URI scheme '${scheme}' is already handled by provider '${existing.id}'`
        );
      }
    }
  }

  providers.push(provider);
  return () => {
    unregisterDirectoryProvider(id);
  };
}

export function unregisterDirectoryProvider(id: string): boolean {
  const trimmed = id.trim().toLowerCase();
  const idx = providers.findIndex(
    (p) => !p.isBuiltin && p.id.toLowerCase() === trimmed
  );
  if (idx < 0) return false;
  providers.splice(idx, 1);
  return true;
}

export function listDirectoryProviders(): FrontendDirectoryProvider[] {
  return [...providers];
}

export function resolveDirectoryProvider(path: string): FrontendDirectoryProvider | null {
  for (const provider of providers) {
    if (!provider.isBuiltin && provider.handles(path)) {
      return provider;
    }
  }
  for (const provider of providers) {
    if (provider.isBuiltin && provider.handles(path)) {
      return provider;
    }
  }
  return null;
}

export function getPathCapabilities(path: string): ProviderCapabilities {
  return resolveDirectoryProvider(path)?.capabilities ?? NO_CAPABILITIES;
}
