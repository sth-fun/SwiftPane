import React from "react";

interface SettingsToggleRowProps {
  label: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}

export const SettingsToggleRow: React.FC<SettingsToggleRowProps> = ({
  label,
  checked,
  onChange,
}) => (
  <label className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] cursor-pointer hover:bg-[var(--bg-hover)] transition-colors">
    <span className="text-[13px] text-[var(--text-primary)]">{label}</span>
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="w-4 h-4 accent-[var(--accent)] cursor-pointer"
    />
  </label>
);
