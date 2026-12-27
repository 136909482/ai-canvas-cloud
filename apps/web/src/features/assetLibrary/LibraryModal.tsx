import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { themeClasses } from "@/styles/themeClasses";

export function LibraryModal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-label={title}
      data-asset-library-overlay
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className={`m-auto max-h-[calc(100dvh-32px)] w-[calc(100%-32px)] overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--panel-bg-strong)] p-0 text-[var(--text-primary)] shadow-2xl backdrop:bg-black/55 ${wide ? "max-w-4xl" : "max-w-md"}`}
    >
      <header className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-5 py-4">
        <h2 className="min-w-0 truncate text-sm font-semibold" title={title}>
          {title}
        </h2>
        <button
          type="button"
          className={`${themeClasses.iconButton} h-8 w-8 shrink-0`}
          aria-label="关闭"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      {children}
    </dialog>,
    document.body,
  );
}
