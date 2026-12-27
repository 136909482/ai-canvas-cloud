import { Search, X } from "lucide-react";
import type { ReactNode } from "react";

export function SettingsGroup({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="sc-group">
      <header>
        <h3>{title}</h3>
        {action}
      </header>
      {children}
    </section>
  );
}
export function SettingsRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="sc-row">
      <div className="min-w-0">
        <div className="sc-label">{label}</div>
        {hint && <div className="sc-hint">{hint}</div>}
      </div>
      {children}
    </div>
  );
}
export function SettingsEmpty({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="py-8 text-center text-[13px] text-[var(--text-muted)]"
    >
      {children}
    </p>
  );
}

export function SettingsSearch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (text: string) => void;
}) {
  return (
    <div className="sc-search">
      <Search size={14} aria-hidden />
      <input
        type="text"
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="sc-input"
      />
      {value && (
        <button
          type="button"
          aria-label={`清空${label}`}
          className="sc-icon"
          onClick={(event) => {
            event.currentTarget.parentElement?.querySelector("input")?.focus();
            onChange("");
          }}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
