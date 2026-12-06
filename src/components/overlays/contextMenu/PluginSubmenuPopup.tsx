import React from "react";
import { ChevronRight, Loader2, Puzzle } from "lucide-react";
import type { Translations } from "../../../i18n/en";
import { normalizeMenuEntries } from "../../../lib/contextMenuItems";
import type {
  PluginContextMenuEntry,
  ResolvedPluginAction,
} from "../../../plugins/types";
import {
  PopupMenuContainer,
  PopupMenuDivider,
  PopupMenuItem,
} from "../../common/PopupMenu";
import type { OpenPluginSubmenu } from "./usePluginSubmenu";

interface PluginContextMenuRowProps {
  entry: PluginContextMenuEntry;
  openSubmenu: OpenPluginSubmenu | null;
  onRunPluginAction: (item: ResolvedPluginAction) => void;
  onOpenGroupSubmenu: (
    entry: Extract<PluginContextMenuEntry, { kind: "group" }>,
    el: HTMLElement
  ) => void;
  onOpenDynamicSubmenu: (
    entry: Extract<PluginContextMenuEntry, { kind: "dynamic-submenu" }>,
    el: HTMLElement
  ) => void;
  onScheduleSubmenuClose: () => void;
}

export const PluginContextMenuRow: React.FC<PluginContextMenuRowProps> = ({
  entry,
  openSubmenu,
  onRunPluginAction,
  onOpenGroupSubmenu,
  onOpenDynamicSubmenu,
  onScheduleSubmenuClose,
}) => {
  if (entry.kind === "action") {
    return (
      <PopupMenuItem
        icon={<Puzzle className="w-3.5 h-3.5" />}
        label={entry.item.action.title}
        onClick={() => onRunPluginAction(entry.item)}
      />
    );
  }

  const isExpanded =
    openSubmenu?.key === entry.key &&
    (openSubmenu.kind === "group" ||
      openSubmenu.status !== "loading" ||
      Boolean(openSubmenu.loadingLabel));

  const handleOpen = (el: HTMLElement) => {
    if (entry.kind === "group") {
      onOpenGroupSubmenu(entry, el);
    } else {
      onOpenDynamicSubmenu(entry, el);
    }
  };

  return (
    <button
      type="button"
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={isExpanded}
      onMouseEnter={(e) => handleOpen(e.currentTarget)}
      onMouseLeave={onScheduleSubmenuClose}
      onClick={(e) => {
        e.stopPropagation();
        handleOpen(e.currentTarget);
      }}
      className={`w-full flex items-center justify-between gap-4 px-2.5 py-1.5 rounded-[5px] text-[12.5px] transition-colors text-[var(--text-primary)] ${
        isExpanded ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]"
      }`}
    >
      <span className="flex items-center gap-2.5 min-w-0">
        <span className="w-4 h-4 flex items-center justify-center shrink-0 text-[var(--text-secondary)]">
          <Puzzle className="w-3.5 h-3.5" />
        </span>
        <span className="truncate">{entry.label}</span>
      </span>
      <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
    </button>
  );
};

interface PluginSubmenuPopupProps {
  openSubmenu: OpenPluginSubmenu | null;
  t: Translations;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onRunPluginAction: (
    item: ResolvedPluginAction,
    extra?: { submenuItemId?: string; payload?: unknown }
  ) => void;
}

export const PluginSubmenuPopup: React.FC<PluginSubmenuPopupProps> = ({
  openSubmenu,
  t,
  onMouseEnter,
  onMouseLeave,
  onRunPluginAction,
}) => {
  if (
    !openSubmenu ||
    (openSubmenu.kind === "dynamic" &&
      openSubmenu.status === "loading" &&
      !openSubmenu.loadingLabel)
  ) {
    return null;
  }

  const readyDynamicEntries =
    openSubmenu.kind === "dynamic" && openSubmenu.status === "ready"
      ? normalizeMenuEntries(
          openSubmenu.items.map((sub, idx) =>
            sub.kind === "divider"
              ? { kind: "separator" as const, key: `sub-div-${idx}` }
              : { kind: "item" as const, key: `${sub.id}-${idx}`, sub }
          )
        )
      : null;

  return (
    <PopupMenuContainer
      x={openSubmenu.x}
      y={openSubmenu.y}
      widthClass="w-[224px]"
      ariaLabel={openSubmenu.label}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {openSubmenu.kind === "group" ? (
        openSubmenu.items.map((item) => (
          <PopupMenuItem
            key={item.key}
            icon={<Puzzle className="w-3.5 h-3.5" />}
            label={item.action.title}
            onClick={() => onRunPluginAction(item)}
          />
        ))
      ) : openSubmenu.status === "loading" ? (
        <PopupMenuItem
          icon={<Loader2 className="w-3.5 h-3.5 animate-spin" />}
          label={openSubmenu.loadingLabel ?? ""}
          disabled
          onClick={() => {}}
        />
      ) : openSubmenu.status === "timeout" ? (
        <PopupMenuItem
          icon={<Puzzle className="w-3.5 h-3.5" />}
          label={t.contextMenu.submenuTimeout}
          disabled
          onClick={() => {}}
        />
      ) : openSubmenu.status === "error" ? (
        <PopupMenuItem
          icon={<Puzzle className="w-3.5 h-3.5" />}
          label={t.contextMenu.submenuError}
          disabled
          onClick={() => {}}
        />
      ) : !readyDynamicEntries || readyDynamicEntries.length === 0 ? (
        <PopupMenuItem
          icon={<Puzzle className="w-3.5 h-3.5" />}
          label={t.contextMenu.submenuEmpty}
          disabled
          onClick={() => {}}
        />
      ) : (
        readyDynamicEntries.map((subEntry) =>
          subEntry.kind === "separator" ? (
            <PopupMenuDivider key={subEntry.key} />
          ) : (
            <PopupMenuItem
              key={subEntry.key}
              icon={<Puzzle className="w-3.5 h-3.5" />}
              label={subEntry.sub.title}
              shortcut={subEntry.sub.shortcut}
              danger={subEntry.sub.danger}
              disabled={subEntry.sub.disabled}
              onClick={() =>
                onRunPluginAction(openSubmenu.item, {
                  submenuItemId: subEntry.sub.id,
                  payload: subEntry.sub.payload,
                })
              }
            />
          )
        )
      )}
    </PopupMenuContainer>
  );
};
