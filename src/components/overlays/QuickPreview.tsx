import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Marked } from "marked";
import { ExternalLink, Maximize2, Minimize2, X, File as FileIcon } from "lucide-react";
import {
  formatMessage,
  getDictionary,
  getPreviewEncodingLabel,
  getPreviewFileTypeLabel,
} from "../../i18n";
import { getPathCapabilities } from "../../lib/directoryProvider";
import { formatBytes, formatDateTime } from "../../lib/format";
import { sanitizeHtml } from "../../lib/sanitizeHtml";
import { api } from "../../lib/tauri";
import { getMatchingPluginPreviewer } from "../../plugins/registry";
import type { PluginPreviewOutput } from "../../plugins/types";
import { pluginWorkerHost } from "../../plugins/workerHost";
import { useAppStore } from "../../stores/useAppStore";
import type { FileEntry, PreviewData } from "../../types";

const ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const safeMarkdown = new Marked({
  renderer: {
    html({ text }) {
      return text.replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch] ?? ch);
    },
  },
});

interface QuickPreviewProps {
  onStepEntry: (delta: -1 | 1) => void;
}

export const QuickPreview: React.FC<QuickPreviewProps> = ({ onStepEntry }) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);
  const previewTarget = useAppStore((s) => s.previewTarget);
  const setPreviewTarget = useAppStore((s) => s.setPreviewTarget);
  const pluginsOverview = useAppStore((s) => s.pluginsOverview);
  const showToast = useAppStore((s) => s.showToast);

  const workerStats = useSyncExternalStore(
    (cb) => pluginWorkerHost.subscribe(cb),
    () => pluginWorkerHost.getSnapshot()
  );
  const trippedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, st] of Object.entries(workerStats)) {
      if (st.status === "tripped") ids.add(id);
    }
    return ids;
  }, [workerStats]);

  const [data, setData] = useState<PreviewData | null>(null);
  const [pluginOutput, setPluginOutput] = useState<PluginPreviewOutput | null>(null);
  const [fallbackPath, setFallbackPath] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actualSize, setActualSize] = useState(false);
  const [prettyJson, setPrettyJson] = useState(true);
  const [renderMarkdown, setRenderMarkdown] = useState(true);

  const entry: FileEntry | null = previewTarget?.entry ?? null;
  const useBuiltinFallback = fallbackPath !== null && fallbackPath === entry?.path;
  const matchedPreviewer = useMemo(
    () => getMatchingPluginPreviewer(pluginsOverview, entry, trippedIds),
    [pluginsOverview, entry, trippedIds]
  );

  useEffect(() => {
    if (!entry) return;
    let cancelled = false;
    const ac = new AbortController();
    setData(null);
    setPluginOutput(null);
    setLoading(true);
    setError(null);
    setActualSize(false);

    const loadBuiltin = () =>
      api
        .getFilePreview(entry.path)
        .then((res) => {
          if (!cancelled) {
            setData(res);
            setLoading(false);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setError(String(err));
            setLoading(false);
          }
        });

    const pluginRecord = matchedPreviewer
      ? pluginsOverview?.plugins.find((p) => p.id === matchedPreviewer.pluginId)
      : undefined;

    if (matchedPreviewer && pluginRecord && !useBuiltinFallback) {
      void pluginWorkerHost
        .invokePreview(pluginRecord, matchedPreviewer.previewer.id, entry, ac.signal)
        .then((out) => {
          if (cancelled) return;
          if (out) {
            setPluginOutput(out);
            setLoading(false);
          } else {
            return loadBuiltin();
          }
        })
        .catch(() => {
          if (!cancelled) {
            void loadBuiltin();
          }
        });
    } else {
      void loadBuiltin();
    }

    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [
    entry?.path,
    matchedPreviewer?.pluginId,
    matchedPreviewer?.previewer.id,
    pluginsOverview,
    useBuiltinFallback,
  ]);

  useEffect(() => {
    if (!entry) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setPreviewTarget(null);
      } else if (e.key === " ") {
        if (
          e.target instanceof HTMLElement &&
          e.target.closest("button, a, input, textarea, select")
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        setPreviewTarget(null);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        onStepEntry(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        onStepEntry(-1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [entry, onStepEntry, setPreviewTarget]);

  const formattedText = useMemo(() => {
    if (!data || data.kind !== "text") return "";
    if (data.isJson && prettyJson && !data.truncated) {
      try {
        return JSON.stringify(JSON.parse(data.content), null, 2);
      } catch {
        return data.content;
      }
    }
    return data.content;
  }, [data, prettyJson]);

  const renderedHtml = useMemo(() => {
    if (!data || data.kind !== "text" || !data.isMarkdown || !renderMarkdown) {
      return "";
    }
    const raw = safeMarkdown.parse(data.content, { async: false }) as string;
    return sanitizeHtml(raw);
  }, [data, renderMarkdown]);

  const handleMarkdownClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement | null)?.closest("a[href]");
    if (!(anchor instanceof HTMLAnchorElement)) return;
    const href = anchor.getAttribute("href")?.trim();
    if (!href) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(href)) {
      void api.openExternalUrl(href).catch((err) => showToast(String(err), "error"));
    } else if (href.startsWith("#")) {
      const id = href.slice(1);
      if (id) {
        const escaped =
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(id)
            : id.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
        e.currentTarget.querySelector(`[id="${escaped}"]`)?.scrollIntoView({ behavior: "smooth" });
      }
    }
  };

  if (!entry) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[3px] p-6"
      onClick={() => setPreviewTarget(null)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={entry.name}
        onClick={(e) => e.stopPropagation()}
        className="w-[min(960px,92vw)] h-[min(700px,86vh)] flex flex-col rounded-xl bg-[var(--bg-modal)] shadow-[var(--shadow-modal)] overflow-hidden"
      >
        {/* Header */}
        <div className="h-11 px-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0 bg-[var(--bg-surface-subtle)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-semibold text-[13.5px] truncate">{entry.name}</span>
            <span className="text-[11.5px] px-2 py-0.5 rounded bg-[var(--bg-hover)] text-[var(--text-secondary)] shrink-0 tabular-nums">
              {formatBytes(entry.size, "auto", locale)}
            </span>
            {data?.kind === "text" && (
              <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                {getPreviewEncodingLabel(data.encoding, t)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {matchedPreviewer && (
              <button
                type="button"
                onClick={() =>
                  setFallbackPath((prev) =>
                    prev === entry?.path ? null : entry?.path ?? null
                  )
                }
                className="h-7 px-2.5 rounded-md text-[12px] bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-90"
              >
                {useBuiltinFallback
                  ? formatMessage(t.preview.usePluginPreview, {
                      title: matchedPreviewer.previewer.title,
                    })
                  : t.preview.useBuiltinPreview}
              </button>
            )}
            {data?.kind === "image" && (
              <button
                type="button"
                onClick={() => setActualSize((v) => !v)}
                className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1 bg-[var(--bg-hover)] hover:bg-[var(--bg-active)]"
              >
                {actualSize ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>{t.preview.fitWindow}</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>{t.preview.actualSize}</span>
                  </>
                )}
              </button>
            )}

            {data?.kind === "text" && data.isJson && !data.truncated && (
              <button
                type="button"
                onClick={() => setPrettyJson((v) => !v)}
                className="h-7 px-2.5 rounded-md text-[12px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)]"
              >
                {prettyJson ? t.preview.rawJson : t.preview.prettyJson}
              </button>
            )}

            {data?.kind === "text" && data.isMarkdown && (
              <button
                type="button"
                onClick={() => setRenderMarkdown((v) => !v)}
                className="h-7 px-2.5 rounded-md text-[12px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)]"
              >
                {renderMarkdown ? t.preview.sourceMd : t.preview.renderedMd}
              </button>
            )}

            {getPathCapabilities(entry.path).openExternal && (
              <button
                type="button"
                onClick={() =>
                  void api
                    .openItem(entry.path)
                    .catch((err) => showToast(String(err), "error"))
                }
                className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1 bg-[var(--bg-hover)] hover:bg-[var(--bg-active)]"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{t.preview.openDefault}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setPreviewTarget(null)}
              aria-label={t.preview.closePreview}
              title={t.preview.closePreview}
              className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-auto bg-[var(--bg-surface)] flex flex-col">
          {loading ? (
            <div className="flex-1 flex items-center justify-center text-[var(--text-muted)]">
              {t.preview.loading}
            </div>
          ) : error ? (
            <div className="flex-1 flex items-center justify-center text-[var(--danger)] px-6 text-center">
              {error}
            </div>
          ) : pluginOutput && !useBuiltinFallback ? (
            pluginOutput.kind === "text" ? (
              <pre className="flex-1 overflow-auto p-4 m-0 mono-font text-[12.5px] leading-[1.55] text-[var(--text-primary)] whitespace-pre select-text">
                {pluginOutput.content}
              </pre>
            ) : pluginOutput.kind === "table" ? (
              <div className="flex-1 overflow-auto p-4">
                <table className="w-full border-collapse text-[12.5px] select-text">
                  <thead>
                    <tr className="bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)]">
                      {pluginOutput.headers.map((h, i) => (
                        <th
                          key={i}
                          className="text-left font-semibold px-3 py-2 text-[var(--text-primary)] whitespace-nowrap"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {pluginOutput.rows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className="border-b border-[var(--border-subtle)]/60 hover:bg-[var(--bg-hover)]"
                      >
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="px-3 py-1.5 text-[var(--text-secondary)] whitespace-nowrap"
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : pluginOutput.kind === "keyValue" ? (
              <div className="flex-1 overflow-auto p-5">
                <div className="max-w-[560px] mx-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] divide-y divide-[var(--border-subtle)] text-[12.5px] select-text">
                  {pluginOutput.pairs.map((pair, idx) => (
                    <div
                      key={idx}
                      className="flex items-start justify-between gap-4 px-3.5 py-2"
                    >
                      <span className="text-[var(--text-muted)] shrink-0">
                        {pair.label}
                      </span>
                      <span className="text-[var(--text-primary)] text-right break-all">
                        {pair.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : pluginOutput.kind === "html" ? (
              <div
                onClick={handleMarkdownClick}
                className="flex-1 overflow-auto px-6 py-4 md-preview text-[13.5px] select-text"
                dangerouslySetInnerHTML={{
                  __html: sanitizeHtml(pluginOutput.html),
                }}
              />
            ) : (
              <iframe
                title={matchedPreviewer?.previewer.title ?? entry.name}
                sandbox="allow-scripts"
                srcDoc={pluginOutput.html}
                className="w-full h-full border-0 bg-white flex-1"
              />
            )
          ) : data?.kind === "image" ? (
            <div className="flex-1 overflow-auto flex p-4 bg-[radial-gradient(circle,rgba(128,128,128,0.08)_1px,transparent_1px)] [background-size:16px_16px]">
              <img
                src={data.url}
                alt={entry.name}
                className={
                  actualSize
                    ? "m-auto max-w-none max-h-none"
                    : "m-auto max-w-full max-h-full object-contain rounded shadow-sm"
                }
              />
            </div>
          ) : data?.kind === "text" ? (
            <div className="flex-1 flex flex-col min-h-0">
              {data.truncated && (
                <div className="px-4 py-1.5 text-[11.5px] bg-[var(--accent-soft)] text-[var(--accent)] border-b border-[var(--border-subtle)] shrink-0">
                  {formatMessage(t.preview.truncatedNoticeTemplate, {
                    size: formatBytes(data.totalBytes, "auto", locale),
                  })}
                </div>
              )}
              {data.isMarkdown && renderMarkdown ? (
                <div
                  onClick={handleMarkdownClick}
                  className="flex-1 overflow-auto px-7 py-5 md-preview text-[13.5px] select-text"
                  dangerouslySetInnerHTML={{ __html: renderedHtml }}
                />
              ) : (
                <pre className="flex-1 overflow-auto p-4 m-0 mono-font text-[12.5px] leading-[1.55] text-[var(--text-primary)] whitespace-pre select-text">
                  {formattedText}
                </pre>
              )}
            </div>
          ) : data?.kind === "binary" ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8">
              <div className="w-16 h-16 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-muted)]">
                <FileIcon className="w-8 h-8" />
              </div>
              <div className="text-[14px] font-medium text-[var(--text-primary)]">
                {t.preview.binaryTitle}
              </div>
              <div className="w-[340px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3.5 space-y-2 text-[12.5px]">
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">{t.preview.typeLabel}</span>
                  <span>
                    {getPreviewFileTypeLabel(
                      entry,
                      Boolean(data.isCloudPlaceholder),
                      t
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">{t.preview.sizeLabel}</span>
                  <span className="tabular-nums">
                    {formatBytes(data.size, "auto", locale)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">{t.preview.createdLabel}</span>
                  <span className="tabular-nums">
                    {formatDateTime(data.createdMs, "standard", t)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">{t.preview.modifiedLabel}</span>
                  <span className="tabular-nums">
                    {formatDateTime(data.modifiedMs, "standard", t)}
                  </span>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {/* Footer Hint */}
        <div className="h-7 px-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] flex items-center justify-between text-[11.5px] text-[var(--text-muted)] shrink-0">
          <span className="truncate">{entry.path}</span>
          <span className="shrink-0">{t.preview.closeHint}</span>
        </div>
      </div>
    </div>
  );
};
