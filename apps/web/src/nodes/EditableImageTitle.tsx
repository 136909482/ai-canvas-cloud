import { useEffect, useRef, useState } from "react";
import { PencilLine } from "lucide-react";

const RENAME_IMAGE = "重命名图片";

export function EditableImageTitle({
  title,
  selected,
  onRename,
  className,
}: {
  title: string;
  selected: boolean;
  onRename: (name: string) => void;
  className: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const active = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const editing = draft !== null;

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    }
  }, [editing]);

  const start = () => {
    if (active.current) return;
    active.current = true;
    setDraft(title);
  };

  const finish = (value?: string) => {
    if (!active.current) return;
    active.current = false;
    setDraft(null);
    const name = value?.trim();
    if (name && name !== title) onRename(name);
  };

  return (
    <div
      className={`group/image-title flex min-w-0 items-center gap-1 ${className}`}
    >
      {editing ? (
        <input
          ref={inputRef}
          aria-label={RENAME_IMAGE}
          value={draft}
          maxLength={120}
          className="nodrag nopan h-5 w-44 min-w-0 rounded border border-[var(--accent-violet)] bg-[var(--panel-bg-strong)] px-1.5 text-xs text-[var(--text-primary)] outline-none"
          onChange={(event) => setDraft(event.currentTarget.value)}
          onBlur={(event) => finish(event.currentTarget.value)}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") {
              event.preventDefault();
              finish(event.currentTarget.value);
            } else if (event.key === "Escape") {
              event.preventDefault();
              finish();
            }
          }}
        />
      ) : (
        <>
          <button
            type="button"
            data-tooltip={title}
            className="nodrag nopan min-w-0 cursor-text truncate rounded text-left hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-[var(--accent-violet)]"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              if (event.detail === 0) start();
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              start();
            }}
          >
            {title}
          </button>
          <button
            type="button"
            aria-label={RENAME_IMAGE}
            data-tooltip={RENAME_IMAGE}
            className={`nodrag nopan flex size-4 shrink-0 items-center justify-center rounded text-[var(--text-muted)] transition-[color,background-color,opacity] hover:bg-[var(--control-bg-hover)] hover:text-[var(--text-primary)] focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline focus-visible:outline-[var(--accent-violet)] ${
              selected
                ? "opacity-100"
                : "pointer-events-none opacity-0 group-hover/image-title:pointer-events-auto group-hover/image-title:opacity-100"
            }`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              start();
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <PencilLine aria-hidden="true" className="size-3" />
          </button>
        </>
      )}
    </div>
  );
}
