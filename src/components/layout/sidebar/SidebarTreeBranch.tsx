import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { getDictionary } from "../../../i18n";
import { findKnownFolderByPath, normalizeFolderKey } from "../../../lib/folderPrefs";
import { api } from "../../../lib/tauri";
import { useAppStore } from "../../../stores/useAppStore";
import type { FileEntry } from "../../../types";
import { FolderFluentIcon, KnownFolderFluentIcon } from "../../icons/FluentIcons";

export interface TreeBranchProps {
  path: string;
  label: string;
  depth: number;
  icon: React.ReactNode;
  activePath: string;
  activePathKey?: string;
  onSelect: (path: string) => void;
  onMiddleClick: (path: string) => void;
  onRightClick?: (e: React.MouseEvent, path: string) => void;
}

export const TreeBranch: React.FC<TreeBranchProps> = React.memo(({
  path,
  label,
  depth,
  icon,
  activePath,
  activePathKey,
  onSelect,
  onMiddleClick,
  onRightClick,
}) => {
  const showHidden = useAppStore((s) => s.showHidden);
  const knownFolders = useAppStore((s) => s.knownFolders);
  const fsRevision = useAppStore((s) => s.fsRevision);
  const lastFsChangedPath = useAppStore((s) => s.lastFsChangedPath);
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [children, setChildren] = useState<FileEntry[] | null>(null);
  const staleRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const lastAppliedRevRef = useRef(fsRevision);
  const lastShowHiddenRef = useRef(showHidden);

  const resolvedActiveKey = activePathKey ?? normalizeFolderKey(activePath);
  const isSelected = resolvedActiveKey === normalizeFolderKey(path);

  useEffect(
    () => () => {
      fetchSeqRef.current += 1;
    },
    []
  );

  const fetchChildren = useCallback(
    async (showLoadingSpinner: boolean) => {
      const seq = ++fetchSeqRef.current;
      if (showLoadingSpinner) setLoading(true);
      try {
        const dirs = await api.listSubfolders(path, showHidden);
        if (fetchSeqRef.current === seq) {
          setChildren(dirs);
        }
      } catch {
        if (fetchSeqRef.current === seq) {
          setChildren([]);
        }
      } finally {
        if (fetchSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [path, showHidden]
  );

  useEffect(() => {
    const revChanged = fsRevision !== lastAppliedRevRef.current;
    const hiddenChanged = showHidden !== lastShowHiddenRef.current;
    if (!revChanged && !hiddenChanged) return;

    lastAppliedRevRef.current = fsRevision;
    lastShowHiddenRef.current = showHidden;

    const matchesChange =
      hiddenChanged ||
      lastFsChangedPath === null ||
      lastFsChangedPath === normalizeFolderKey(path);

    if (!matchesChange) return;

    if (expanded) {
      staleRef.current = false;
      void fetchChildren(false);
    } else if (children !== null) {
      staleRef.current = true;
    }
  }, [
    fsRevision,
    lastFsChangedPath,
    showHidden,
    expanded,
    path,
    children,
    fetchChildren,
  ]);

  const toggleExpand = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !expanded;
    setExpanded(next);
    if (next && (children === null || staleRef.current) && !loading) {
      staleRef.current = false;
      await fetchChildren(children === null);
    }
  };

  return (
    <div>
      <div
        onContextMenu={(e) => onRightClick?.(e, path)}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        className={`relative group flex items-center gap-1.5 h-[30px] pr-2 rounded-[6px] text-[13px] transition-colors ${
          isSelected
            ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
            : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        }`}
      >
        {isSelected && (
          <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full bg-[var(--accent)]" />
        )}
        <button
          type="button"
          onClick={(e) => void toggleExpand(e)}
          aria-label={expanded ? t.sidebar.collapseTree : t.sidebar.expandTree}
          aria-expanded={expanded}
          className="w-4 h-4 shrink-0 flex items-center justify-center rounded hover:bg-[var(--bg-active)] text-[var(--text-muted)]"
        >
          {expanded ? (
            <ChevronDown className="w-3 h-3" />
          ) : (
            <ChevronRight className="w-3 h-3" />
          )}
        </button>
        <button
          type="button"
          onClick={() => onSelect(path)}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              onMiddleClick(path);
            }
          }}
          className="flex-1 min-w-0 h-full flex items-center gap-1.5 text-left truncate cursor-pointer"
        >
          <span className="shrink-0 flex items-center justify-center">{icon}</span>
          <span className="truncate">{label}</span>
        </button>
      </div>

      {expanded && (
        <div className="mt-0.5 space-y-0.5">
          {loading ? (
            <div
              style={{ paddingLeft: `${30 + depth * 14}px` }}
              className="text-[11.5px] text-[var(--text-muted)] py-1"
            >
              {t.sidebar.loading}
            </div>
          ) : children && children.length > 0 ? (
            children.map((sub) => {
              const kf = findKnownFolderByPath(sub.path, knownFolders);
              return (
                <TreeBranch
                  key={sub.path}
                  path={sub.path}
                  label={sub.name}
                  depth={depth + 1}
                  icon={
                    kf ? (
                      <KnownFolderFluentIcon id={kf.id} className="w-4 h-4" />
                    ) : (
                      <FolderFluentIcon className="w-4 h-4" />
                    )
                  }
                  activePath={activePath}
                  activePathKey={resolvedActiveKey}
                  onSelect={onSelect}
                  onMiddleClick={onMiddleClick}
                  onRightClick={onRightClick}
                />
              );
            })
          ) : (
            <div
              style={{ paddingLeft: `${30 + depth * 14}px` }}
              className="text-[11.5px] text-[var(--text-muted)] py-1"
            >
              {t.sidebar.emptyFolder}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
