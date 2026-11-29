import React, { useEffect, useRef, useState } from "react";

interface InputDialogProps {
  open: boolean;
  title: string;
  placeholder: string;
  initialValue?: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: (value: string) => void;
  onClose: () => void;
}

export const InputDialog: React.FC<InputDialogProps> = ({
  open,
  title,
  placeholder,
  initialValue = "",
  confirmLabel,
  cancelLabel,
  onConfirm,
  onClose,
}) => {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setValue(initialValue);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 15);
    return () => window.clearTimeout(timer);
  }, [open, initialValue]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    onConfirm(value.trim());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-[380px] rounded-xl bg-[var(--bg-modal)] shadow-[var(--shadow-modal)] p-5 space-y-4"
      >
        <div className="text-[15px] font-semibold text-[var(--text-primary)]">{title}</div>
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          className="w-full h-9 px-3 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] focus:border-[var(--accent)] outline-none text-[13px]"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3.5 rounded-md text-[12.5px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)]"
          >
            {cancelLabel}
          </button>
          <button
            type="submit"
            disabled={!value.trim()}
            className="h-8 px-4 rounded-md text-[12.5px] font-medium bg-[var(--accent)] text-white hover:opacity-90 disabled:opacity-45"
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
};
