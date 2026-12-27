import { type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { X, type LucideIcon } from "lucide-react";
import { useAuthStore } from "@/features/auth/useAuthStore";
import styles from "./ActivityPanel.module.css";

interface ActivityPanelProps<T extends string> {
  id: string;
  title: string;
  icon?: LucideIcon;
  compact?: boolean;
  subtitle?: string;
  toolbar?: ReactNode;
  panelRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  actions: ReactNode;
  tabs?: { value: T; label: string; count?: number }[];
  selected: T;
  onSelect?: (value: T) => void;
  children: ReactNode;
}

export function ActivityPanel<T extends string>({
  id,
  title,
  icon: Icon,
  panelRef,
  onClose,
  actions,
  compact,
  subtitle,
  toolbar,
  tabs,
  selected,
  onSelect,
  children,
}: ActivityPanelProps<T>) {
  const verified = useAuthStore(
    (state) => state.session?.user.emailVerified ?? true,
  );
  return createPortal(
    <div
      className={styles.panel}
      ref={panelRef}
      role="dialog"
      id={id}
      tabIndex={-1}
      aria-label={title}
      data-testid={id}
      data-verified={verified}
      data-compact={compact}
      onKeyDown={(event) => {
        // The canvas also handles Delete and single-letter shortcuts.
        if (event.key !== "Escape" && event.key !== "Tab")
          event.stopPropagation();
      }}
    >
      <header className={styles.header}>
        <h2>
          {Icon && <Icon size={17} aria-hidden />}
          {title}
          {subtitle && <span>{subtitle}</span>}
        </h2>
        {actions}
        <button
          type="button"
          className={styles.action}
          aria-label="关闭面板"
          title="关闭面板"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      {toolbar}
      {tabs && onSelect && (
        <div className={styles.tabs} role="tablist" aria-label={title + "筛选"}>
          {tabs.map(({ value, label, count }, index) => (
            <button
              key={value}
              id={id + "-" + value}
              type="button"
              role="tab"
              aria-controls={id + "-list"}
              aria-selected={value === selected}
              tabIndex={value === selected ? 0 : -1}
              onClick={() => onSelect(value)}
              onKeyDown={(event) => {
                const next = {
                  ArrowLeft: (index + tabs.length - 1) % tabs.length,
                  ArrowRight: (index + 1) % tabs.length,
                  Home: 0,
                  End: tabs.length - 1,
                }[event.key];
                if (next === undefined) return;
                event.preventDefault();
                onSelect(tabs[next].value);
                const buttons =
                  event.currentTarget.parentElement?.querySelectorAll("button");
                buttons?.[next]?.focus();
              }}
            >
              {label}
              {count !== undefined && count > 0 && <span>{count}</span>}
            </button>
          ))}
        </div>
      )}
      <div
        key={selected}
        className={styles.list}
        role={tabs ? "tabpanel" : undefined}
        tabIndex={0}
        id={id + "-list"}
        aria-labelledby={tabs ? id + "-" + selected : undefined}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function ActivityEmpty({
  icon: Icon,
  title,
  description,
  testId,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  testId?: string;
}) {
  return (
    <div className={styles.empty} data-testid={testId} role="status">
      <span className={styles.illustration} aria-hidden>
        <Icon size={23} strokeWidth={1.6} />
      </span>
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
  );
}
