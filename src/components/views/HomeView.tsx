import React from "react";
import { Clock } from "lucide-react";
import {
  formatMessage,
  getDictionary,
  getDriveDisplayName,
  getDriveTypeLabel,
  getKnownFolderLabel,
} from "../../i18n";
import { formatBytes, getTabTitle } from "../../lib/format";
import { useAppStore } from "../../stores/useAppStore";
import { VIRTUAL_RECYCLE_BIN, type PaneId } from "../../types";
import {
  CustomPinFolderIcon,
  DriveFluentIcon,
  KnownFolderFluentIcon,
  RecycleBinFluentIcon,
} from "../icons/FluentIcons";

interface HomeViewProps {
  paneId: PaneId;
}

export const HomeView: React.FC<HomeViewProps> = ({ paneId }) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);
  const knownFolders = useAppStore((s) => s.knownFolders);
  const hiddenKnownIds = useAppStore((s) => s.hiddenKnownIds);
  const customPinned = useAppStore((s) => s.customPinned);
  const drives = useAppStore((s) => s.drives);
  const recentEnabled = useAppStore((s) => s.recentEnabled);
  const recentLimit = useAppStore((s) => s.recentLimit);
  const recentPaths = useAppStore((s) => s.recentPaths);
  const navigatePane = useAppStore((s) => s.navigatePane);
  const openNewTab = useAppStore((s) => s.openNewTab);

  const openPath = (path: string) => {
    void navigatePane(paneId, path, true);
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6 bg-[var(--bg-surface)]">
      <div>
        <h1 className="text-[18px] font-semibold text-[var(--text-primary)]">{t.home.title}</h1>
        <p className="text-[12.5px] text-[var(--text-secondary)] mt-0.5">{t.home.subtitle}</p>
      </div>

      {/* Pinned Cards */}
      <section>
        <h2 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2.5">
          {t.home.pinnedSection}
        </h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-2.5">
          {knownFolders
            .filter((kf) => !hiddenKnownIds.includes(kf.id))
            .map((kf) => (
              <button
                key={kf.id}
                type="button"
                onClick={() => openPath(kf.path)}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    void openNewTab(paneId, kf.path, true);
                  }
                }}
                className="flex items-center gap-3 p-3 rounded-lg bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-left transition-colors"
              >
                <KnownFolderFluentIcon id={kf.id} className="w-7 h-7 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                    {getKnownFolderLabel(kf.id, kf.name, t)}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">{kf.path}</div>
                </div>
              </button>
            ))}

          {customPinned.map((cp) => (
            <button
              key={cp.id}
              type="button"
              onClick={() => openPath(cp.path)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  void openNewTab(paneId, cp.path, true);
                }
              }}
              className="flex items-center gap-3 p-3 rounded-lg bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-left transition-colors"
            >
              <CustomPinFolderIcon className="w-7 h-7 shrink-0" />
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                  {cp.name}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] truncate">{cp.path}</div>
              </div>
            </button>
          ))}

          <button
            type="button"
            onClick={() => openPath(VIRTUAL_RECYCLE_BIN)}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                void openNewTab(paneId, VIRTUAL_RECYCLE_BIN, true);
              }
            }}
            className="flex items-center gap-3 p-3 rounded-lg bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-left transition-colors"
          >
            <RecycleBinFluentIcon className="w-7 h-7 shrink-0" />
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                {t.sidebar.recycleBin}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate">
                {t.home.recycleBinSubtitle}
              </div>
            </div>
          </button>
        </div>
      </section>

      {/* Drives Cards */}
      <section>
        <h2 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2.5">
          {t.home.drivesSection}
        </h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
          {drives.map((drive) => {
            const used = Math.max(0, drive.totalBytes - drive.freeBytes);
            const pct = drive.totalBytes > 0 ? Math.min(100, (used / drive.totalBytes) * 100) : 0;
            const isHigh = pct >= 90;

            return (
              <button
                key={drive.path}
                type="button"
                onClick={() => openPath(drive.path)}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    void openNewTab(paneId, drive.path, true);
                  }
                }}
                className="flex items-start gap-3 p-3.5 rounded-lg bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-left transition-colors"
              >
                <DriveFluentIcon className="w-8 h-8 shrink-0 mt-0.5" isSystem={drive.isSystem} />
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                    {getDriveDisplayName(drive, t)}
                  </div>
                  {drive.totalBytes > 0 ? (
                    <>
                      <div className="w-full h-1.5 rounded-full bg-[var(--bg-active)] overflow-hidden mt-2">
                        <div
                          style={{ width: `${pct}%` }}
                          className={`h-full rounded-full transition-all ${
                            isHigh ? "bg-[var(--danger)]" : "bg-[var(--accent)]"
                          }`}
                        />
                      </div>
                      <div className="text-[11.5px] text-[var(--text-secondary)] mt-1.5 tabular-nums">
                        {formatMessage(t.home.freeOfTemplate, {
                          free: formatBytes(drive.freeBytes, "auto", locale),
                          total: formatBytes(drive.totalBytes, "auto", locale),
                        })}
                      </div>
                    </>
                  ) : (
                    <div className="text-[11.5px] text-[var(--text-muted)] mt-1.5">
                      {getDriveTypeLabel(drive.driveType, t)}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Recent Folders */}
      {recentEnabled && (
        <section>
          <h2 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2.5">
            {t.home.recentSection}
          </h2>
          {recentPaths.length === 0 ? (
            <div className="text-[12.5px] text-[var(--text-muted)] py-2">{t.home.noRecent}</div>
          ) : (
            <div className="space-y-1">
              {recentPaths.slice(0, recentLimit).map((rp) => (
                <button
                  key={rp}
                  type="button"
                  onClick={() => openPath(rp)}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      void openNewTab(paneId, rp, true);
                    }
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-md hover:bg-[var(--bg-hover)] text-left transition-colors"
                >
                  <Clock className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                  <span className="text-[13px] font-medium text-[var(--text-primary)] shrink-0">
                    {getTabTitle(rp, t)}
                  </span>
                  <span className="text-[12px] text-[var(--text-muted)] truncate">{rp}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
