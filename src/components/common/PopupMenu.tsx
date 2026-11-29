import React, { useLayoutEffect, useRef, useState } from "react";

interface PopupMenuContainerProps {
  x: number;
  y: number;
  widthClass?: string;
  children: React.ReactNode;
}

export const PopupMenuContainer: React.FC<PopupMenuContainerProps> = ({
  x,
  y,
  widthClass = "w-[238px]",
  children,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    if (!menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - rect.height - 8)),
    });
  }, [x, y, children]);

  return (
    <div
      ref={menuRef}
      style={{ left: pos.left, top: pos.top }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      className={`fixed z-50 ${widthClass} p-1 flex flex-col rounded-[9px] bg-[var(--bg-menu)] backdrop-blur-md shadow-[var(--shadow-menu)] select-none`}
    >
      {children}
    </div>
  );
};

interface PopupMenuItemProps {
  icon: React.ReactNode;
  label: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: (e: React.MouseEvent) => void;
}

export const PopupMenuItem: React.FC<PopupMenuItemProps> = ({
  icon,
  label,
  shortcut,
  danger = false,
  disabled = false,
  onClick,
}) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className={`w-full flex items-center justify-between gap-4 px-2.5 py-1.5 rounded-[5px] text-[12.5px] transition-colors ${
      danger
        ? "text-[var(--danger)] hover:bg-red-500/10"
        : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
    } disabled:opacity-40 disabled:pointer-events-none`}
  >
    <span className="flex items-center gap-2.5 min-w-0">
      <span
        className={`w-4 h-4 flex items-center justify-center shrink-0 ${
          danger ? "text-[var(--danger)]" : "text-[var(--text-secondary)]"
        }`}
      >
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </span>
    {shortcut && (
      <span className="text-[11px] text-[var(--text-muted)] shrink-0">
        {shortcut}
      </span>
    )}
  </button>
);

export const PopupMenuDivider: React.FC = () => (
  <div className="my-1 h-px bg-[var(--border-subtle)]" />
);
