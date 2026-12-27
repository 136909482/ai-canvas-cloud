import { useEffect, useRef, useState } from "react";
import { useDialogFocus } from "./useDialogFocus";

export function useActivityPanel() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const panelRef = useDialogFocus<HTMLDivElement>(
    open,
    close,
    '[role="tab"][aria-selected="true"]',
  );

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !rootRef.current?.contains(event.target) &&
        !panelRef.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, panelRef]);

  return {
    rootRef,
    panelRef,
    open,
    close,
    toggle: () => setOpen((value) => !value),
  };
}
