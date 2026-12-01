import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { formatMessage, getDictionary } from "../../../i18n";
import { api } from "../../../lib/tauri";
import { useAppStore } from "../../../stores/useAppStore";
import type { AppInfo } from "../../../types";
import { AppBrandIcon } from "../../icons/AppBrandIcon";

const FALLBACK_APP_INFO: AppInfo = {
  version: "0.1.0",
  buildNumber: "0",
  tauriVersion: "2",
  arch: "x64",
  os: "Windows",
};

const OPEN_SOURCE_CREDITS = [
  "Tauri",
  "Rust",
  "windows-rs",
  "React",
  "TypeScript",
  "Zustand",
  "TanStack Virtual",
  "Tailwind CSS",
  "Lucide",
  "marked",
  "encoding_rs",
  "notify",
];

export function formatVersionDisplay(
  version: string,
  buildNumber?: string,
  buildLabel = "build"
): string {
  const trimmed = String(buildNumber ?? "").trim();
  if (trimmed && trimmed !== "0") {
    return `v${version} (${buildLabel} ${trimmed})`;
  }
  return `v${version}`;
}

export function formatSystemInfo(info: AppInfo): string {
  return [
    `SwiftPane ${formatVersionDisplay(info.version, info.buildNumber)}`,
    `Platform: ${info.os} (${info.arch})`,
    `Runtime: Tauri ${info.tauriVersion} · Rust · WebView2`,
  ].join("\n");
}

export const AboutSettingsTab: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);
  const updateStatus = useAppStore((s) => s.updateStatus);
  const updateInfo = useAppStore((s) => s.updateInfo);
  const updateProgress = useAppStore((s) => s.updateProgress);
  const updateError = useAppStore((s) => s.updateError);
  const autoCheckUpdates = useAppStore((s) => s.autoCheckUpdates);
  const setAutoCheckUpdates = useAppStore((s) => s.setAutoCheckUpdates);
  const checkForUpdates = useAppStore((s) => s.checkForUpdates);
  const installUpdate = useAppStore((s) => s.installUpdate);

  const [info, setInfo] = useState<AppInfo>(FALLBACK_APP_INFO);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    useAppStore.getState().clearTransientUpdateFeedback();
    void api
      .getAppInfo()
      .then((res) => {
        if (mountedRef.current && res) setInfo(res);
      })
      .catch(() => {});
    return () => {
      mountedRef.current = false;
      useAppStore.getState().clearTransientUpdateFeedback();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyInfo = async () => {
    try {
      await api.clipboardCopyText(formatSystemInfo(info));
      if (!mountedRef.current) return;
      useAppStore.getState().showToast(t.toasts.systemInfoCopied, "info");
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setCopied(false);
        }
        copyTimerRef.current = null;
      }, 1800);
    } catch (err) {
      if (mountedRef.current) {
        useAppStore.getState().showToast(String(err), "error");
      }
    }
  };

  const handleOpenLink = async (url: string) => {
    try {
      await api.openExternalUrl(url);
    } catch (err) {
      useAppStore.getState().showToast(String(err), "error");
    }
  };

  const resources = [
    {
      label: t.settings.linkRepo,
      hint: t.settings.linkRepoHint,
      url: "https://github.com/sth-fun/SwiftPane",
    },
    {
      label: t.settings.linkReleases,
      hint: t.settings.linkReleasesHint,
      url: "https://github.com/sth-fun/SwiftPane/releases",
    },
    {
      label: t.settings.linkIssues,
      hint: t.settings.linkIssuesHint,
      url: "https://github.com/sth-fun/SwiftPane/issues/new",
    },
    {
      label: t.settings.linkLicense,
      hint: t.settings.linkLicenseHint,
      url: "https://github.com/sth-fun/SwiftPane/blob/main/LICENSE",
    },
  ];

  const versionDisplay = formatVersionDisplay(
    info.version,
    info.buildNumber,
    t.settings.buildLabel
  );

  const metadataRows = [
    {
      label: t.settings.architectureLabel,
      value: `${info.os} (${info.arch})`,
      mono: false,
    },
    {
      label: t.settings.runtimeLabel,
      value: `Tauri ${info.tauriVersion} · Rust · WebView2`,
      mono: false,
    },
    {
      label: t.settings.licenseLabel,
      value: t.settings.licenseValue,
      mono: false,
    },
  ];

  const isInstalling =
    updateStatus === "downloading" ||
    updateStatus === "verifying" ||
    updateStatus === "installing" ||
    updateStatus === "restarting";
  const hasUpdate = Boolean(updateInfo?.updateAvailable);

  const stageLabel =
    updateStatus === "downloading"
      ? formatMessage(t.settings.updateDownloading, {
          percent: updateProgress?.percent ?? 0,
        })
      : updateStatus === "verifying"
        ? t.settings.updateVerifying
        : updateStatus === "installing"
          ? t.settings.updateInstalling
          : t.settings.updateRestarting;

  return (
    <div className="space-y-5">
      {/* 1. Brand Header Card */}
      <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
        <div className="flex items-center gap-3.5 min-w-0">
          <AppBrandIcon className="w-12 h-12 shrink-0" />
          <div className="min-w-0">
            <div className="text-[16px] font-semibold text-[var(--text-primary)]">
              {t.app.name}
            </div>
            <div className="text-[12.5px] text-[var(--text-secondary)] mt-0.5">
              {t.app.tagline}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleCopyInfo()}
          className="shrink-0 h-8 px-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors"
        >
          {copied ? (
            <Check className="w-3.5 h-3.5 text-[var(--accent)]" />
          ) : (
            <Copy className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
          )}
          <span>{copied ? t.settings.copied : t.settings.copySystemInfo}</span>
        </button>
      </div>

      {/* 2. Version & Environment Table */}
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] divide-y divide-[var(--border-subtle)] text-[12.5px]">
        <div className="px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="text-[var(--text-secondary)]">
              {t.settings.versionLabel}
            </span>
            <div className="flex items-center gap-2.5 flex-wrap justify-end">
              <span className="font-medium text-[var(--text-primary)] mono-font">
                {versionDisplay}
              </span>

              {isInstalling ? (
                <button
                  type="button"
                  disabled
                  className="h-7 px-2.5 rounded-md text-[12px] font-medium bg-[var(--accent)] text-white opacity-90 flex items-center gap-1.5"
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{stageLabel}</span>
                </button>
              ) : hasUpdate && updateInfo ? (
                updateInfo.canSelfUpdate ? (
                  <button
                    type="button"
                    onClick={() => void installUpdate()}
                    className="h-7 px-2.5 rounded-md text-[12px] font-medium bg-[var(--accent)] text-white hover:opacity-90 flex items-center gap-1.5 transition-opacity"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      {formatMessage(t.settings.updateToVersion, {
                        version: updateInfo.latestVersion,
                      })}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleOpenLink("https://swiftpane.sthfun.app/#download")}
                    className="h-7 px-2.5 rounded-md text-[12px] font-medium bg-[var(--accent)] text-white hover:opacity-90 flex items-center gap-1.5 transition-opacity"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>
                      {formatMessage(t.settings.downloadVersion, {
                        version: updateInfo.latestVersion,
                      })}
                    </span>
                  </button>
                )
              ) : (
                <>
                  {updateStatus === "up-to-date" && (
                    <span className="text-[11.5px] font-medium text-[var(--accent)]">
                      {t.settings.upToDate}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={updateStatus === "checking"}
                    onClick={() => void checkForUpdates({ silent: false })}
                    className="h-7 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-[var(--text-secondary)] ${
                        updateStatus === "checking" ? "animate-spin" : ""
                      }`}
                    />
                    <span>
                      {updateStatus === "checking"
                        ? t.settings.checkingUpdates
                        : t.settings.checkForUpdates}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>

          {isInstalling && updateStatus === "downloading" && (
            <div className="w-full h-1.5 rounded-full bg-[var(--bg-hover)] overflow-hidden mt-2">
              <div
                className="h-full bg-[var(--accent)] transition-all duration-150"
                style={{
                  width: `${Math.max(0, Math.min(100, updateProgress?.percent ?? 0))}%`,
                }}
              />
            </div>
          )}

          {hasUpdate && updateInfo && !updateInfo.canSelfUpdate && (
            <div className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
              {t.settings.updateReadOnlyHint}
            </div>
          )}

          {updateError && (
            <div className="mt-1.5 text-[11.5px] text-[var(--danger)] break-words">
              {updateStatus === "error"
                ? formatMessage(t.settings.updateCheckFailedDetail, {
                    error: updateError,
                  })
                : updateError}
            </div>
          )}
        </div>

        <label className="flex items-center justify-between px-3.5 py-2.5 gap-3 cursor-pointer hover:bg-[var(--bg-hover)] transition-colors">
          <span className="text-[var(--text-secondary)]">
            {t.settings.autoCheckUpdates}
          </span>
          <input
            type="checkbox"
            checked={autoCheckUpdates}
            onChange={(e) => setAutoCheckUpdates(e.target.checked)}
            className="w-4 h-4 accent-[var(--accent)] cursor-pointer shrink-0"
          />
        </label>

        {metadataRows.map((row) => (
          <div key={row.label} className="flex items-center justify-between px-3.5 py-2.5">
            <span className="text-[var(--text-secondary)]">{row.label}</span>
            <span
              className={`font-medium text-[var(--text-primary)] ${
                row.mono ? "mono-font" : ""
              }`}
            >
              {row.value}
            </span>
          </div>
        ))}
      </div>

      {/* 3. Resources & Support Links */}
      <div className="space-y-2">
        <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {t.settings.linksTitle}
        </div>
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] divide-y divide-[var(--border-subtle)] overflow-hidden">
          {resources.map((item) => (
            <button
              key={item.url}
              type="button"
              onClick={() => void handleOpenLink(item.url)}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-[var(--bg-hover)] transition-colors"
            >
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                  {item.label}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)] truncate">
                  {item.hint}
                </div>
              </div>
              <ExternalLink className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            </button>
          ))}
        </div>
      </div>

      {/* 4. Open-Source Credits */}
      <div className="space-y-2">
        <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {t.settings.creditsTitle}
        </div>
        <p className="text-[12px] text-[var(--text-secondary)]">{t.settings.creditsDesc}</p>
        <div className="flex flex-wrap gap-1.5">
          {OPEN_SOURCE_CREDITS.map((dep) => (
            <span
              key={dep}
              className="px-2 py-0.5 rounded-md text-[11.5px] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
            >
              {dep}
            </span>
          ))}
        </div>
      </div>

      {/* 5. Legal Footer */}
      <div className="pt-1 text-center text-[11.5px] text-[var(--text-muted)]">
        {t.settings.copyright}
      </div>
    </div>
  );
};
