import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { Crop } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { readCropGrid, type CropGrid } from "@/features/imageCrop/grid";
import {
  getCanvasNodeById,
  isConnectedImageSourceNode,
} from "@/store/canvasConnectionSources";
import {
  DEFAULT_IMAGE_CROP_NODE_WIDTH,
  DEFAULT_IMAGE_CROP_NODE_HEIGHT,
} from "@/store/canvasLayoutGeometry";
import { getOrderedStringIds } from "@/store/canvasNodeData";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import { useHistoryStore } from "@/store/useHistoryStore";
import { useProjectStore } from "@/store/useProjectStore";
import type { AppNodeProps } from "@/types";
import { recordComponentRender } from "@/utils/performanceDiagnostics";
import { NodeHeader, NodeResizerPreset } from "../nodeShell";
import {
  getNodeShellClassName,
  IMAGE_CARD_CONTENT_CLASS,
} from "../nodeShellClassName";
import { areNodeContentPropsEqual } from "../nodePropComparators";
import emptyStyles from "../GenerateNode/ImageNodeEmptyState.module.css";
import { CropStage, type CropSource } from "./CropStage";
import { CropDialog, CropToolbars } from "./CropControls";

type CropNodeProps = Pick<
  AppNodeProps<"imageCropNode">,
  "id" | "data" | "selected"
>;

function aspectRatio(width: unknown, height: unknown) {
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    return undefined;
  return width / height;
}

const frameLimits = {
  minWidth: 180,
  minHeight: 144,
  maxWidth: 820,
  maxHeight: 860,
};

export const ImageCropNode = memo(function ImageCropNode({
  id,
  data,
  selected,
}: AppNodeProps<"imageCropNode">) {
  recordComponentRender("ImageCropNode");
  const source = useCanvasStore(
    useShallow((state) => {
      const node = getCanvasNodeById(state.nodes, data.sourceImageNodeId);
      if (!isConnectedImageSourceNode(node) || !node.data.imageUrl) return null;
      const label = [
        node.data.name,
        node.data.customImageName,
        node.data.label,
        node.data.generatedImageTitle,
      ].find(
        (value): value is string =>
          typeof value === "string" && Boolean(value.trim()),
      );
      const asset = node.data.imageAsset;
      return {
        ratio:
          aspectRatio(asset?.originalWidth, asset?.originalHeight) ??
          aspectRatio(
            node.data.imageNaturalWidth,
            node.data.imageNaturalHeight,
          ) ??
          aspectRatio(node.data.imageWidth, node.data.imageHeight) ??
          aspectRatio(asset?.displayWidth, asset?.displayHeight),
        url: node.data.imageUrl,
        asset,
        alt: label || "输入图片",
      };
    }),
  );
  // Fit a newly connected image once. Preserve saved custom layouts on mount.
  const previousUrl = useRef(source?.url);
  useEffect(() => {
    const changed = previousUrl.current !== source?.url;
    previousUrl.current = source?.url;
    if (!source?.ratio) return;
    const store = useCanvasStore.getState();
    const node = getCanvasNodeById(store.nodes, id);
    if (!node || node.resizing) return;
    const width = node.width ?? DEFAULT_IMAGE_CROP_NODE_WIDTH;
    const height = node.height ?? DEFAULT_IMAGE_CROP_NODE_HEIGHT;
    if (
      !changed &&
      (width !== DEFAULT_IMAGE_CROP_NODE_WIDTH ||
        height !== DEFAULT_IMAGE_CROP_NODE_HEIGHT ||
        node.data.lastRunAt)
    )
      return;

    const edge = Math.max(width, height) - 2;
    const nextWidth = Math.min(
      frameLimits.maxWidth,
      Math.max(
        frameLimits.minWidth,
        Math.round(edge * Math.min(1, source.ratio)) + 2,
      ),
    );
    const nextHeight = Math.min(
      frameLimits.maxHeight,
      Math.max(
        frameLimits.minHeight,
        Math.round(edge * Math.min(1, 1 / source.ratio)) + 2,
      ),
    );
    if (width !== nextWidth || height !== nextHeight) {
      store.updateNodeData(id, { width: nextWidth, height: nextHeight });
    }
  }, [id, source?.url, source?.ratio]);

  return (
    <CropCard
      key={source?.url}
      id={id}
      data={data}
      selected={selected}
      source={source}
    />
  );
}, areNodeContentPropsEqual);

function CropCard({
  id,
  data,
  selected,
  source,
}: CropNodeProps & { source: CropSource | null }) {
  const grid = useMemo(() => readCropGrid(data), [data]);
  const running = data.status === "running";
  const outputIds = getOrderedStringIds(data.outputPreviewNodeIds);
  const [expanded, setExpanded] = useState(false);
  const confirming = useFeedbackStore((state) => Boolean(state.confirmRequest));

  const change = (next: CropGrid) => {
    if (running || next === grid) return;
    useHistoryStore.getState().runTracked(() =>
      useCanvasStore.getState().updateNodeData(id, {
        ...next,
        errorMsg: "",
        status: "idle",
      }),
    );
  };
  const expand = () => {
    if (source && !running) setExpanded(true);
  };

  const run = async () => {
    const store = useCanvasStore.getState();
    if (!source || running) return;
    const count = grid.rowCount * grid.columnCount;
    const removed = outputIds.slice(count).filter((previewId) => {
      const preview = getCanvasNodeById(store.nodes, previewId);
      return (
        preview?.type === "generatedPreviewNode" &&
        preview.data.sourceGenerateNodeId === id
      );
    }).length;
    if (removed) {
      const accepted = await useFeedbackStore.getState().confirm({
        title: `重新裁切为 ${count} 张？`,
        message: `将移除多出的 ${removed} 张裁切结果及其连线，其余结果按顺序更新。可撤销本次裁切。`,
        confirmLabel: "重新裁切",
        tone: "danger",
      });
      if (!accepted) return;
      const current = useCanvasStore.getState();
      if (
        getCanvasNodeById(current.nodes, id)?.data !== data ||
        current.edges !== store.edges ||
        getCanvasNodeById(current.nodes, data.sourceImageNodeId)?.data
          .imageUrl !== source.url
      ) {
        useFeedbackStore
          .getState()
          .notify({ tone: "info", title: "画布已变化，请重新确认裁切" });
        return;
      }
    }
    const history = useHistoryStore.getState();
    history.beginTransaction();
    try {
      await store.runImageCropNode(
        id,
        useProjectStore.getState().activeProjectId,
      );
    } finally {
      history.commitTransaction();
    }
  };

  return (
    <>
      <div
        data-testid={`node-${id}`}
        className={getNodeShellClassName({ selected })}
      >
        <NodeResizerPreset
          selected={selected}
          {...frameLimits}
          keepAspectRatio={Boolean(source)}
          hideVisuals
        />
        <NodeHeader
          variant="floating"
          constrainToNode
          icon={<Crop />}
          title="图像裁切"
          titleClassName="text-xs font-medium leading-5"
          right={
            source && (
              <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                · {grid.rowCount} × {grid.columnCount}
              </span>
            )
          }
        />
        <Handle
          type="target"
          position={Position.Left}
          id="input"
          aria-label="图片输入"
          className="handle-orb-anchor !w-[18px] !h-[18px] !rounded-full !border-0 !bg-transparent !p-0 !z-30"
        >
          <span className="handle-orb handle-orb--target">
            <span className="handle-orb__glow" />
            <span className="handle-orb__ring" />
            <span className="handle-orb__dot" />
          </span>
        </Handle>
        {/* Crop outputs are connected automatically, one edge per result. */}
        <Handle
          type="source"
          position={Position.Right}
          id="output"
          isConnectable={false}
          className="!pointer-events-none !opacity-0"
        />
        <div
          className={IMAGE_CARD_CONTENT_CLASS}
          onDoubleClick={(event) => {
            event.stopPropagation();
            expand();
          }}
        >
          {source ? (
            <CropStage
              source={source}
              grid={grid}
              onChange={change}
              disabled={!selected || running || expanded}
            />
          ) : (
            <div className={`${emptyStyles.emptyState} !pt-0`}>
              <Crop className={emptyStyles.icon} />
              <span className={emptyStyles.hint}>连接图片节点以裁切图片</span>
            </div>
          )}
        </div>
      </div>
      {selected && !expanded && !confirming && (
        <CropToolbars
          id={id}
          grid={grid}
          onChange={change}
          disabled={running}
          hasSource={Boolean(source)}
          outputCount={outputIds.length}
          error={data.errorMsg}
          onExpand={expand}
          onRun={run}
        />
      )}
      {expanded && source && (
        <CropDialog
          source={source}
          grid={grid}
          onChange={change}
          onClose={() => setExpanded(false)}
        />
      )}
    </>
  );
}
