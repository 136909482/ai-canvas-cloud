import { Fragment, memo, useEffect, useMemo, useState } from "react";
import { Handle, Position, useUpdateNodeInternals } from "@xyflow/react";
import { ScissorsLineDashed } from "lucide-react";
import { getSplitterPartsHeight } from "@/store/canvasLayoutGeometry";
import { parseSplitterSeparator } from "@/store/canvasTextSplitterRuntime";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useHistoryStore } from "@/store/useHistoryStore";
import type { AppNodeProps } from "@/types";
import { NodeHeader, NodeResizerPreset } from "../nodeShell";
import {
  getNodeShellClassName,
  IMAGE_CARD_CONTENT_CLASS,
} from "../nodeShellClassName";
import { areNodeContentPropsEqual } from "../nodePropComparators";
import emptyStyles from "../GenerateNode/ImageNodeEmptyState.module.css";
import { SplitterToolbars } from "./SplitterToolbars";
import { SplitterDialog } from "./SplitterDialog";
import styles from "./TextSplitterNode.module.css";

function SplitterHandle({
  id,
  input = false,
}: {
  id: string;
  input?: boolean;
}) {
  const type = input ? "target" : "source";
  return (
    <Handle
      type={type}
      position={input ? Position.Left : Position.Right}
      id={id}
      className="handle-orb-anchor !w-[18px] !h-[18px] !rounded-full !border-0 !bg-transparent !p-0"
    >
      <span className={`handle-orb handle-orb--${type}`}>
        <span className="handle-orb__glow" />
        <span className="handle-orb__ring" />
        <span className="handle-orb__dot" />
      </span>
    </Handle>
  );
}

function SourcePreview({
  text,
  separator,
}: {
  text: string;
  separator: string;
}) {
  // Only render the visible excerpt. The expanded view keeps the original text.
  const excerpt = text.slice(0, 1600);
  if (!separator) return excerpt;
  const marker = separator
    .replaceAll("\n", "↵")
    .replaceAll("\t", "⇥")
    .replaceAll(" ", "·");
  return excerpt.split(separator, 100).map((piece, index) => (
    <Fragment key={index}>
      {index > 0 && (
        <>
          <span className={styles.marker}>{marker}</span>
          {"\n"}
        </>
      )}
      {piece}
    </Fragment>
  ));
}

export const TextSplitterNode = memo(function TextSplitterNode({
  id,
  type,
  data,
  selected,
}: AppNodeProps<"inlineTextSplitterNode" | "textSplitterNode">) {
  const inline = type === "inlineTextSplitterNode";
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const updateNodeInternals = useUpdateNodeInternals();
  const input = typeof data.inputText === "string" ? data.inputText : "";
  const separator =
    typeof data.separator === "string"
      ? data.separator
      : inline
        ? "*"
        : "\\n\\n";
  const parts = useMemo(
    () =>
      inline && Array.isArray(data.parts)
        ? data.parts.filter((part): part is string => typeof part === "string")
        : [],
    [inline, data.parts],
  );
  const outputCount =
    !inline && Array.isArray(data.outputNodeIds)
      ? data.outputNodeIds.length
      : parts.length;
  const connected = Boolean(data.connectedTextNode);
  const hasInput = connected && Boolean(input.trim());
  const canExpand = parts.length > 0 || hasInput;
  const minHeight = parts.length ? getSplitterPartsHeight(parts.length) : 144;

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, parts.length, updateNodeInternals]);

  const save = (nextParts: string[]) => {
    useHistoryStore
      .getState()
      .runTracked(() =>
        useCanvasStore
          .getState()
          .updateNodeData(id, { parts: nextParts, errorMsg: "" }),
      );
    setEditingIndex(null);
  };

  return (
    <>
      <div
        data-testid={`node-${id}`}
        className={getNodeShellClassName({ selected })}
      >
        <NodeResizerPreset
          selected={selected}
          minWidth={260}
          minHeight={minHeight}
          maxWidth={900}
          maxHeight={Math.max(1200, minHeight)}
          hideVisuals
        />
        <NodeHeader
          variant="floating"
          constrainToNode
          icon={<ScissorsLineDashed />}
          title="文本分割"
          titleClassName="text-xs font-medium leading-5"
          right={
            outputCount > 0 && (
              <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                · {connected ? "" : "已断开 · 保留 "}
                {outputCount} 段
              </span>
            )
          }
        />
        <SplitterHandle id="input" input />
        {parts.length ? (
          <div className={`node-drag-handle ${styles.rows}`}>
            {parts.map((part, index) => (
              <div key={index} className={styles.row}>
                <div
                  className={styles.part}
                  title={part || "双击编辑片段"}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    setEditingIndex(index);
                  }}
                >
                  <span className={styles.number}>
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className={styles.text}>
                    {part.trim() || "双击编辑片段"}
                  </span>
                </div>
                <SplitterHandle id={`part-${index}`} />
              </div>
            ))}
          </div>
        ) : (
          <div className={IMAGE_CARD_CONTENT_CLASS}>
            {hasInput ? (
              <div
                className={styles.preview}
                title="双击查看原文"
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  setEditingIndex(0);
                }}
              >
                <SourcePreview
                  text={input}
                  separator={parseSplitterSeparator(separator)}
                />
              </div>
            ) : (
              <div className={`${emptyStyles.emptyState} !pt-0`}>
                <ScissorsLineDashed className={emptyStyles.icon} />
                <span className={emptyStyles.hint}>
                  {connected ? "上游文本为空" : "连接文本节点以分割内容"}
                </span>
              </div>
            )}
          </div>
        )}
        {!inline && <SplitterHandle id="output" />}
      </div>
      {selected && editingIndex === null && (
        <SplitterToolbars
          id={id}
          inline={inline}
          input={hasInput ? input : ""}
          parts={parts}
          outputCount={outputCount}
          separator={separator}
          error={data.errorMsg}
          onExpand={canExpand ? () => setEditingIndex(0) : undefined}
        />
      )}
      {editingIndex !== null && canExpand && (
        <SplitterDialog
          input={hasInput ? input : ""}
          parts={parts}
          initialIndex={editingIndex}
          onSave={save}
          onClose={() => setEditingIndex(null)}
        />
      )}
    </>
  );
}, areNodeContentPropsEqual);
