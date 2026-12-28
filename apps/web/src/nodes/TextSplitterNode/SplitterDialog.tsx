import { useState } from "react";
import { ScissorsLineDashed, X } from "lucide-react";
import panel from "@/components/CanvasGenerationBar.module.css";
import { GenerationPromptDialog } from "@/features/canvasGeneration/GenerationPromptDialog";
import { themeClasses } from "@/styles/themeClasses";
import styles from "./TextSplitterNode.module.css";

export function SplitterDialog({
  input,
  parts,
  initialIndex,
  onSave,
  onClose,
}: {
  input: string;
  parts: string[];
  initialIndex: number;
  onSave: (parts: string[]) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(parts);
  const editing = draft.length > 0;
  const [showSource, setShowSource] = useState(!editing);
  const title = editing ? "编辑分段" : "查看原文";

  return (
    <GenerationPromptDialog
      ariaLabel={title}
      onClose={onClose}
      initialFocusSelector={
        editing ? `[data-part="${initialIndex}"]` : "textarea"
      }
    >
      <section
        className={panel.panel}
        data-expanded="true"
        onKeyDown={(event) => {
          if (
            editing &&
            !event.nativeEvent.isComposing &&
            event.key === "Enter" &&
            (event.ctrlKey || event.metaKey)
          ) {
            event.preventDefault();
            onSave(draft);
          }
        }}
      >
        <header className="flex items-center gap-2">
          <ScissorsLineDashed className="h-4 w-4 text-[var(--text-muted)]" />
          <h2 className="text-sm font-medium">{title}</h2>
          {editing && (
            <span className="text-xs text-[var(--text-muted)]">
              · {draft.length} 段
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            {editing && input && (
              <button
                type="button"
                aria-pressed={showSource}
                onClick={() => setShowSource(!showSource)}
                className={`${themeClasses.nodeToolbarButton} h-8 px-3 text-xs`}
              >
                {showSource ? "返回分段" : "查看原文"}
              </button>
            )}
            <button
              type="button"
              className={`${themeClasses.nodeToolbarButton} h-8 w-8`}
              aria-label="关闭"
              title="关闭"
              onClick={onClose}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>
        {showSource ? (
          <textarea
            readOnly
            aria-label="上游原文"
            className={`${themeClasses.nodeTextarea} text-splitter-scrollbar min-h-0 flex-1 resize-none p-4 text-sm leading-7`}
            value={input}
          />
        ) : (
          <div className="text-splitter-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
            {draft.map((part, index) => (
              <label key={index} className={styles.editRow}>
                <span className={styles.number}>
                  {String(index + 1).padStart(2, "0")}
                </span>
                <textarea
                  className={`${themeClasses.nodeTextarea} text-splitter-scrollbar w-full resize-y px-4 py-3 text-sm leading-6`}
                  rows={3}
                  aria-label={`第 ${index + 1} 段`}
                  data-part={index}
                  value={part}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setDraft((current) =>
                      current.map((text, i) => (i === index ? value : text)),
                    );
                  }}
                />
              </label>
            ))}
          </div>
        )}
        {editing && (
          <footer className="flex items-center justify-end gap-2 text-xs">
            <button
              type="button"
              className={`${themeClasses.nodeToolbarButton} h-9 px-4`}
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              className={`${themeClasses.nodePrimaryButton} h-9 px-5`}
              onClick={() => onSave(draft)}
            >
              保存分段
            </button>
          </footer>
        )}
      </section>
    </GenerationPromptDialog>
  );
}
