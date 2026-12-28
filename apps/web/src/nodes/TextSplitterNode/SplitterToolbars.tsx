import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import { Position } from "@xyflow/react";
import { ArrowUp, Copy, Maximize } from "lucide-react";
import { StableNodeToolbar } from "@/components/StableNodeToolbar";
import panel from "@/components/CanvasGenerationBar.module.css";
import {
  isRemovedSplitterOutput,
  parseSplitterSeparator,
  splitText,
} from "@/store/canvasTextSplitterRuntime";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import { useHistoryStore } from "@/store/useHistoryStore";
import { themeClasses } from "@/styles/themeClasses";
import { copyTextToClipboard } from "@/utils/copyTextToClipboard";
import { InlineSelect } from "../InlineSelect";
import { getEditableImageToolbarOffset } from "../nodeHeaderStyles";
import styles from "./TextSplitterNode.module.css";

const presets = [
  { value: "*", label: "星号 *", triggerLabel: "*" },
  { value: "\\n", label: "换行", trailing: "↵" },
  { value: "\\n\\n", label: "空行", trailing: "↵↵" },
  { value: "\\t", label: "制表符", trailing: "⇥" },
];
const options = [...presets, { value: "custom", label: "自定义" }];
const stopGesture = (event: SyntheticEvent) => event.stopPropagation();

function SeparatorPicker({ id, value }: { id: string; value: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const custom = editing || !presets.some((preset) => preset.value === value);
  useEffect(() => {
    if (!editing || document.activeElement === inputRef.current) return;
    // The menu first restores focus to its trigger.
    const frame = window.requestAnimationFrame(() =>
      inputRef.current?.select(),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [editing]);
  const change = (separator: string) => {
    useHistoryStore
      .getState()
      .runTracked(
        () =>
          useCanvasStore
            .getState()
            .updateNodeData(id, { separator, errorMsg: "" }),
        { deferCommit: editing },
      );
  };

  return (
    <div className={styles.picker} data-custom={custom}>
      {custom && (
        <input
          ref={inputRef}
          className="nodrag nopan nowheel"
          aria-label="自定义分隔符"
          placeholder="输入符号"
          value={value}
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
          onChange={(event) => change(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (
              !event.nativeEvent.isComposing &&
              (event.key === "Enter" || event.key === "Escape")
            ) {
              event.currentTarget.blur();
            }
          }}
        />
      )}
      <InlineSelect
        appearance="ghost"
        menuPlacement="top"
        menuClassName="w-36"
        value={custom ? "custom" : value}
        options={options}
        ariaLabel="选择分隔符"
        stopCanvasGesture={stopGesture}
        onChange={(choice) => {
          if (choice === "custom") {
            setEditing(true);
          } else {
            setEditing(false);
            change(choice);
          }
        }}
      />
    </div>
  );
}

interface SplitterToolbarsProps {
  id: string;
  inline: boolean;
  input: string;
  parts: string[];
  outputCount: number;
  separator: string;
  error: string;
  onExpand?: () => void;
}

export function SplitterToolbars({
  id,
  inline,
  input,
  parts,
  outputCount,
  separator,
  error,
  onExpand,
}: SplitterToolbarsProps) {
  const confirming = useFeedbackStore((state) => Boolean(state.confirmRequest));
  const count = useMemo(
    () => splitText(input, parseSplitterSeparator(separator)).length,
    [input, separator],
  );
  const canRun = count > 0 && Boolean(separator);
  const runLabel = outputCount ? "重新分割" : "分割文本";
  const copyLabel = parts.length ? "复制全部分段" : "复制原文";
  const expandLabel = parts.length ? "放大编辑" : "放大预览";
  const status = !input
    ? "等待文本"
    : !separator
      ? "请输入分隔符"
      : !count
        ? "无有效分段"
        : outputCount === count
          ? "重新分割"
          : `预计 ${count} 段`;

  const copy = async () => {
    const { notify } = useFeedbackStore.getState();
    try {
      await copyTextToClipboard(parts.length ? parts.join("\n") : input);
      notify({
        tone: "success",
        title: parts.length ? "已复制全部分段" : "已复制原文",
      });
    } catch {
      notify({ tone: "error", title: "复制失败，请检查剪贴板权限" });
    }
  };
  const run = async () => {
    const store = useCanvasStore.getState();
    const removed = inline
      ? store.edges.filter((edge) => isRemovedSplitterOutput(edge, id, count))
          .length
      : outputCount - count;
    if (removed > 0) {
      const data = store.nodes.find((node) => node.id === id)?.data;
      const accepted = await useFeedbackStore.getState().confirm({
        title: `重新分割为 ${count} 段？`,
        message: inline
          ? `超出新段数的 ${removed} 条下游连线将断开，其余连线按段号保留。可撤销本次分割。`
          : `将移除多出的 ${removed} 个文本节点和它们的连线。可撤销本次分割。`,
        confirmLabel: "重新分割",
        tone: "danger",
      });
      if (!accepted) return;
      const current = useCanvasStore.getState();
      if (
        current.nodes.find((node) => node.id === id)?.data !== data ||
        current.edges !== store.edges
      ) {
        useFeedbackStore
          .getState()
          .notify({ tone: "info", title: "画布已变化，请重新确认分割" });
        return;
      }
    }
    useHistoryStore
      .getState()
      .runTracked(() =>
        inline
          ? store.syncInlineTextSplitterParts(id)
          : store.syncTextSplitterOutputs(id),
      );
  };

  if (confirming) return null;
  return (
    <>
      {onExpand && (
        <StableNodeToolbar
          position={Position.Top}
          offset={getEditableImageToolbarOffset}
          hideWhenNodeOffscreen
          hideWhenNodeDragging
        >
          <div
            role="toolbar"
            aria-label="文本分割快捷操作"
            className={`nodrag nopan flex items-center gap-1 p-[5px] ${themeClasses.nodeToolbarPanel}`}
          >
            <button
              type="button"
              onClick={copy}
              className={`${themeClasses.nodeToolbarButton} h-7 w-7`}
              aria-label={copyLabel}
              title={copyLabel}
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onExpand}
              className={`${themeClasses.nodeToolbarButton} h-7 w-7`}
              aria-label={expandLabel}
              title={expandLabel}
            >
              <Maximize className="h-3.5 w-3.5" />
            </button>
          </div>
        </StableNodeToolbar>
      )}
      <StableNodeToolbar
        position={Position.Bottom}
        offset={12}
        hideWhenNodeDragging
        hideWhenNodeOffscreen
        portalToCanvasOverlay
        horizontalViewportPadding={12}
        style={{ zIndex: 25 }}
        className="canvas-generation-toolbar nodrag nopan nowheel"
      >
        <section
          aria-label="文本分割设置"
          className={`${panel.panel} ${panel.enter} ${styles.bar}`}
          onPointerDown={stopGesture}
          onMouseDown={stopGesture}
          onClick={stopGesture}
          onKeyDown={stopGesture}
          onPaste={stopGesture}
        >
          <span>分隔符</span>
          <SeparatorPicker id={id} value={separator} />
          <span className={styles.status} role="status" title={error || status}>
            {error || status}
          </span>
          <button
            type="button"
            onClick={run}
            disabled={!canRun}
            className={`${themeClasses.nodeToolbarButton} ${panel.submit}`}
            aria-label={runLabel}
            title={
              !canRun
                ? status
                : outputCount
                  ? `重新分割为 ${count} 段，替换现有内容`
                  : runLabel
            }
            data-testid={`run-${inline ? "inline-" : ""}text-splitter-${id}`}
          >
            <ArrowUp className="h-5 w-5" strokeWidth={2.25} />
          </button>
        </section>
      </StableNodeToolbar>
    </>
  );
}
