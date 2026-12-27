import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useDialogFocus } from "@/hooks/useDialogFocus";

interface SettingsSubdialogProps {
  id: string;
  title: string;
  description?: ReactNode;
  closeLabel?: string;
  onClose: () => void;
  busy?: boolean;
  initialFocus?: string;
  size?: "compact" | "normal" | "wide";
  toolbar?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

export function SettingsSubdialog({
  id,
  title,
  description,
  closeLabel,
  onClose,
  busy = false,
  initialFocus,
  size = "normal",
  toolbar,
  children,
  footer,
}: SettingsSubdialogProps) {
  const dismiss = () => {
    if (!busy) onClose();
  };
  const ref = useDialogFocus<HTMLDivElement>(true, dismiss, initialFocus);
  return createPortal(
    <div
      className="sc-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        aria-busy={busy}
        tabIndex={-1}
        ref={ref}
        className="sc-modal settings-content-enter"
        data-size={size}
      >
        <header>
          <div className="min-w-0">
            <h2 id={id}>{title}</h2>
            {description && <div className="sc-hint">{description}</div>}
          </div>
          <button
            type="button"
            aria-label={closeLabel ?? `关闭${title}`}
            className="sc-icon"
            onClick={dismiss}
            disabled={busy}
          >
            <X size={17} />
          </button>
        </header>
        {toolbar && <div className="sc-modal-toolbar">{toolbar}</div>}
        <div className="sc-modal-content">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function SettingsConfirm({
  title,
  children,
  action,
  danger = false,
  onClose,
  onConfirm,
}: {
  title: string;
  children: ReactNode;
  action: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <SettingsSubdialog
      id="sc-confirm-title"
      title={title}
      size="compact"
      onClose={onClose}
      initialFocus="[data-cancel]"
      footer={
        <>
          <button
            className="sc-button"
            type="button"
            data-cancel
            onClick={onClose}
          >
            取消
          </button>
          <button
            className={`sc-button ${danger ? "sc-danger" : "sc-primary"}`}
            type="button"
            onClick={onConfirm}
          >
            {action}
          </button>
        </>
      }
    >
      <p className="leading-6 text-[var(--text-secondary)]">{children}</p>
    </SettingsSubdialog>
  );
}
