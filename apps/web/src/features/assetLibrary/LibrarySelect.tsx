import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { MenuSurface } from "@/components/MenuSurface";
import { themeClasses } from "@/styles/themeClasses";

export function LibrarySelect({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !root.current?.contains(event.target) &&
        !menu.current?.contains(event.target)
      )
        setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    menu.current
      ?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
      ?.focus();
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  return (
    <div ref={root} className="relative max-w-44 min-w-0">
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className={`${themeClasses.secondaryButton} h-9 max-w-full gap-2 px-3 text-xs disabled:opacity-50`}
      >
        <span className="truncate">
          {options.find((option) => option.value === value)?.label ?? "文件夹"}
        </span>
        <ChevronDown size={13} className="shrink-0" />
      </button>
      {createPortal(
        <MenuSurface
          ref={menu}
          open={open}
          anchorRef={trigger}
          role="listbox"
          aria-label={label}
          data-asset-library-overlay
          className={`fixed left-0 top-0 z-50 max-h-[min(320px,50dvh)] min-w-44 overflow-y-auto p-1 ${themeClasses.strongPanel}`}
          onKeyDown={(event) => {
            const buttons = Array.from(
              menu.current?.querySelectorAll<HTMLButtonElement>(
                'button[role="option"]',
              ) ?? [],
            );
            const index = buttons.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
              event.preventDefault();
              buttons[
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : (index +
                        (event.key === "ArrowDown" ? 1 : -1) +
                        buttons.length) %
                      buttons.length
              ]?.focus();
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              trigger.current?.focus();
            } else if (event.key === "Tab") setOpen(false);
          }}
        >
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              title={option.label}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
                trigger.current?.focus();
              }}
              className="flex w-full min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-[var(--text-secondary)] hover:bg-[var(--control-bg-hover)] focus:bg-[var(--control-bg-hover)] focus:outline-none"
            >
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.value === value && (
                <Check size={13} className="shrink-0" />
              )}
            </button>
          ))}
        </MenuSurface>,
        document.body,
      )}
    </div>
  );
}
