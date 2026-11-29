import React from "react";

export interface SidebarRowProps {
  label: string;
  title?: string;
  icon: React.ReactNode;
  active: boolean;
  indent?: boolean;
  onClick: () => void;
  onMiddleClick?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}

export const SidebarRow: React.FC<SidebarRowProps> = ({
  label,
  title,
  icon,
  active,
  indent = true,
  onClick,
  onMiddleClick,
  onContextMenu,
}) => (
  <div
    role="button"
    tabIndex={0}
    title={title}
    onClick={onClick}
    onKeyDown={(e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onClick();
      }
    }}
    onAuxClick={(e) => {
      if (e.button === 1 && onMiddleClick) {
        e.preventDefault();
        onMiddleClick();
      }
    }}
    onContextMenu={onContextMenu}
    className={`relative flex items-center gap-2.5 h-[31px] pr-2.5 rounded-[6px] cursor-pointer text-[13px] transition-colors ${
      indent ? "pl-8" : "pl-3"
    } ${
      active
        ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
        : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
    }`}
  >
    {active && (
      <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full bg-[var(--accent)]" />
    )}
    <span className="shrink-0 flex items-center justify-center">{icon}</span>
    <span className="truncate">{label}</span>
  </div>
);
