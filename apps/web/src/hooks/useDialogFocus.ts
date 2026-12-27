import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "summary",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

// A submit button can lose focus when disabled. Keep Escape and Tab on the
// topmost modal even while the active element is temporarily the document body.
const modalSelector = '[role="dialog"][aria-modal="true"]';
const modals = new Set<Element>();

export function useDialogFocus<T extends HTMLElement>(
  open: boolean,
  onClose: () => void,
  initialFocusSelector?: string,
): RefObject<T | null> {
  const dialogRef = useRef<T | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;

    const modal = dialogRef.current;
    if (modal?.matches(modalSelector)) modals.add(modal);
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frameId = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      const initialFocus = initialFocusSelector
        ? dialog?.querySelector<HTMLElement>(initialFocusSelector)
        : null;
      const firstFocusable =
        dialog?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (initialFocus ?? firstFocusable ?? dialog)?.focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        (event.key !== "Escape" && event.key !== "Tab")
      )
        return;
      const top = Array.from(modals).at(-1);
      if (top && top !== dialogRef.current) return;
      const activeDialog =
        document.activeElement instanceof Element
          ? document.activeElement.closest(modalSelector)
          : null;
      if (
        activeDialog &&
        !modals.has(activeDialog) &&
        activeDialog !== dialogRef.current
      )
        return;

      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (!dialogRef.current) return;

      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter(
        (element) =>
          !element.hidden &&
          element.getAttribute("aria-hidden") !== "true" &&
          element.getClientRects().length > 0,
      );
      if (focusable.length === 0) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable.at(-1) ?? first;
      if (!dialogRef.current.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      if (modal) modals.delete(modal);
      window.cancelAnimationFrame(frameId);
      document.removeEventListener("keydown", handleKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [initialFocusSelector, open]);

  return dialogRef;
}
