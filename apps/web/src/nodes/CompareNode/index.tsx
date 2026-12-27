import type {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  SyntheticEvent,
} from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { ArrowLeftRight, Columns2, MousePointerClick } from "lucide-react";
import { CanvasImagePreview } from "@/components/CanvasImagePreview";
import { StableNodeToolbar } from "@/components/StableNodeToolbar";
import { loadImageDimensions } from "@/features/generateQueue/previewUtils";
import { getCanvasNodeById } from "@/store/canvasConnectionSources";
import { DEFAULT_COMPARE_NODE_WIDTH } from "@/store/canvasLayoutGeometry";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useHistoryStore } from "@/store/useHistoryStore";
import { themeClasses } from "@/styles/themeClasses";
import { getWorkspaceAssetThumbnailRelativePath } from "@/utils/workspaceImageAsset";
import {
  isImageSourceNodeType,
  type AppNodeProps,
  type CompareImageSlot,
  type CompareMode,
  type WorkspaceImageAsset,
} from "@/types";
import { recordComponentRender } from "@/utils/performanceDiagnostics";
import { useShallow } from "zustand/react/shallow";
import { NodeHeader, NodeResizerPreset } from "../nodeShell";
import { getEditableImageToolbarOffset } from "../nodeHeaderStyles";
import { getNodeShellClassName } from "../nodeShellClassName";
import { areNodeContentPropsEqual } from "../nodePropComparators";

type CompareNodeProps = AppNodeProps<"compareNode">;

type CompareImageSource = {
  slot: CompareImageSlot;
  imageUrl: string | null;
  label: string;
  thumbnailRelativePath?: string;
  aspectRatio?: number;
};

const COMPARE_IMAGE_KEY_SEPARATOR = "\u0000";
const FRAME_PADDING = 3;
const FRAME_INSET = 2 * (FRAME_PADDING + 1);
const MAX_FRAME_WIDTH = 960;
const MAX_FRAME_HEIGHT = 760;
const MIN_IMAGE_FRAME_EDGE = 100;

function getAspectRatio(width: unknown, height: unknown) {
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return undefined;
  }
  return width / height;
}

function getImageFrameSize(
  aspectRatio: number,
  frameWidth = DEFAULT_COMPARE_NODE_WIDTH,
) {
  const maxContentWidth = Math.min(
    MAX_FRAME_WIDTH - FRAME_INSET,
    Math.floor((MAX_FRAME_HEIGHT - FRAME_INSET) * aspectRatio),
  );
  const minContentWidth = Math.ceil(
    (MIN_IMAGE_FRAME_EDGE - FRAME_INSET) * Math.max(1, aspectRatio),
  );
  const width = Math.max(
    1,
    Math.min(
      maxContentWidth,
      Math.max(minContentWidth, Math.round(frameWidth - FRAME_INSET)),
    ),
  );
  const height = Math.min(
    MAX_FRAME_HEIGHT - FRAME_INSET,
    Math.max(1, Math.round(width / aspectRatio)),
  );
  return { width: width + FRAME_INSET, height: height + FRAME_INSET };
}

function encodeCompareImageSource(source: CompareImageSource) {
  return [
    source.slot,
    source.imageUrl ?? "",
    source.label,
    source.thumbnailRelativePath ?? "",
    source.aspectRatio ?? "",
  ].join(COMPARE_IMAGE_KEY_SEPARATOR);
}

function decodeCompareImageSource(
  key: string,
  fallbackSlot: CompareImageSlot,
): CompareImageSource {
  const [
    slot,
    imageUrl = "",
    label = slotLabel(fallbackSlot),
    thumbnailRelativePath = "",
    aspectRatio = "",
  ] = key.split(COMPARE_IMAGE_KEY_SEPARATOR);
  return {
    slot: slot === "image2" ? "image2" : "image1",
    imageUrl: imageUrl || null,
    label,
    thumbnailRelativePath: thumbnailRelativePath || undefined,
    aspectRatio: Number(aspectRatio) || undefined,
  };
}

function buildCompareImageAsset(
  source: CompareImageSource,
): WorkspaceImageAsset | null {
  return source.thumbnailRelativePath
    ? {
        relativePath: "",
        mimeType: "",
        fileName: "",
        thumbnailRelativePath: source.thumbnailRelativePath,
      }
    : null;
}

const UI_TEXT = {
  title: "图片对比",
  sliderMode: "滑块",
  toggleMode: "切换",
  image1: "图1",
  image2: "图2",
  emptyTitle: "连接两张图片开始对比",
  emptyDescription: "左上接图1，左下接图2",
  missingImage1: "等待连接图1",
  missingImage2: "等待连接图2",
} as const;

const COMPARE_TOOLS = [
  { mode: "slider", label: UI_TEXT.sliderMode, Icon: Columns2 },
  { mode: "toggle", label: UI_TEXT.toggleMode, Icon: MousePointerClick },
] as const;

function clampSliderPosition(value: number) {
  if (Number.isNaN(value)) {
    return 50;
  }

  return Math.min(100, Math.max(0, value));
}

function slotLabel(slot: CompareImageSlot) {
  return slot === "image1" ? UI_TEXT.image1 : UI_TEXT.image2;
}

export const CompareNode = memo(function CompareNode({
  id,
  data,
  selected,
  dragging,
}: CompareNodeProps) {
  recordComponentRender("CompareNode");
  const connectedImageKeys = useCanvasStore(
    useShallow((s) => {
      const bySlot = new Map<CompareImageSlot, CompareImageSource>();

      for (const edge of s.edges) {
        if (
          edge.target !== id ||
          (edge.targetHandle !== "image1" && edge.targetHandle !== "image2")
        ) {
          continue;
        }

        const sourceNode = getCanvasNodeById(s.nodes, edge.source);
        if (!sourceNode || !isImageSourceNodeType(sourceNode.type)) {
          continue;
        }

        const imageUrl =
          typeof sourceNode.data?.imageUrl === "string"
            ? sourceNode.data.imageUrl
            : null;
        const label =
          typeof sourceNode.data?.label === "string"
            ? sourceNode.data.label
            : typeof sourceNode.data?.name === "string" &&
                sourceNode.data.name.trim()
              ? sourceNode.data.name
              : typeof sourceNode.data?.prompt === "string" &&
                  sourceNode.data.prompt.trim()
                ? sourceNode.data.prompt
                : sourceNode.id;
        const thumbnailRelativePath = getWorkspaceAssetThumbnailRelativePath(
          sourceNode.data?.imageAsset,
        );
        const imageAsset = sourceNode.data?.imageAsset as
          WorkspaceImageAsset | null | undefined;
        const aspectRatio =
          getAspectRatio(
            imageAsset?.originalWidth,
            imageAsset?.originalHeight,
          ) ??
          getAspectRatio(
            sourceNode.data?.imageNaturalWidth,
            sourceNode.data?.imageNaturalHeight,
          ) ??
          getAspectRatio(
            sourceNode.data?.imageWidth,
            sourceNode.data?.imageHeight,
          );

        bySlot.set(edge.targetHandle, {
          slot: edge.targetHandle,
          imageUrl,
          label,
          thumbnailRelativePath,
          aspectRatio,
        });
      }

      return [
        encodeCompareImageSource(
          bySlot.get("image1") ?? {
            slot: "image1",
            imageUrl: null,
            label: UI_TEXT.image1,
          },
        ),
        encodeCompareImageSource(
          bySlot.get("image2") ?? {
            slot: "image2",
            imageUrl: null,
            label: UI_TEXT.image2,
          },
        ),
      ];
    }),
  );
  const { updateNodeData, isResizing } = useCanvasStore(
    useShallow((s) => ({
      updateNodeData: s.updateNodeData,
      isResizing: Boolean(getCanvasNodeById(s.nodes, id)?.resizing),
    })),
  );
  const runTracked = useHistoryStore((s) => s.runTracked);

  const connectedImages = useMemo(() => {
    return {
      image1: decodeCompareImageSource(connectedImageKeys[0] ?? "", "image1"),
      image2: decodeCompareImageSource(connectedImageKeys[1] ?? "", "image2"),
    };
  }, [connectedImageKeys]);

  const stopCanvasGesture = (event: SyntheticEvent) => {
    event.stopPropagation();
  };

  const stageRef = useRef<HTMLDivElement | null>(null);

  const mode = data.mode === "toggle" ? "toggle" : "slider";
  const activeSlot: CompareImageSlot =
    data.activeSlot === "image2" ? "image2" : "image1";
  const sliderPosition = clampSliderPosition(
    typeof data.sliderPosition === "number" ? data.sliderPosition : 50,
  );
  const liveSliderPositionRef = useRef(sliderPosition);
  const hasImage1 = Boolean(connectedImages.image1.imageUrl);
  const hasImage2 = Boolean(connectedImages.image2.imageUrl);
  const hasBothImages = hasImage1 && hasImage2;
  const previewSlot = hasBothImages
    ? activeSlot
    : hasImage1
      ? "image1"
      : "image2";
  const previewImage = connectedImages[previewSlot];
  const { imageUrl: frameImageUrl, aspectRatio: storedAspectRatio } =
    mode === "slider" && hasImage1 ? connectedImages.image1 : previewImage;
  const [loadedImage, setLoadedImage] = useState<{
    imageUrl: string;
    aspectRatio: number;
  } | null>(null);
  const frameAspectRatio = frameImageUrl
    ? (storedAspectRatio ??
      (loadedImage?.imageUrl === frameImageUrl
        ? loadedImage.aspectRatio
        : undefined))
    : undefined;
  const minFrameSize = frameAspectRatio
    ? getImageFrameSize(frameAspectRatio, 0)
    : { width: 320, height: 260 };

  useEffect(() => {
    if (!frameImageUrl || storedAspectRatio) return;

    let cancelled = false;
    void loadImageDimensions(frameImageUrl)
      .then(({ width, height }) => {
        const aspectRatio = getAspectRatio(width, height);
        if (!cancelled && aspectRatio) {
          setLoadedImage({ imageUrl: frameImageUrl, aspectRatio });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [frameImageUrl, storedAspectRatio]);

  useEffect(() => {
    if (!frameAspectRatio || dragging || isResizing) return;

    const node = getCanvasNodeById(useCanvasStore.getState().nodes, id);
    if (node?.type !== "compareNode" || node.dragging || node.resizing) return;

    const size = getImageFrameSize(frameAspectRatio, node.width);
    if (size.width !== node.width || size.height !== node.height) {
      updateNodeData(id, size);
    }
  }, [dragging, frameAspectRatio, id, isResizing, updateNodeData]);

  const setMode = (nextMode: CompareMode) => {
    runTracked(() => updateNodeData(id, { mode: nextMode }));
  };

  const setActiveSlot = (slot: CompareImageSlot) => {
    runTracked(() => updateNodeData(id, { activeSlot: slot }));
  };

  const toggleActiveSlot = () => {
    setActiveSlot(activeSlot === "image1" ? "image2" : "image1");
  };

  const handleTogglePreview = (event: SyntheticEvent) => {
    stopCanvasGesture(event);
    if (!hasBothImages) {
      return;
    }
    toggleActiveSlot();
  };

  const updateStageSliderPosition = useCallback((value: number) => {
    const nextValue = clampSliderPosition(value);
    liveSliderPositionRef.current = nextValue;
    stageRef.current?.style.setProperty(
      "--compare-slider-position",
      `${nextValue}%`,
    );
  }, []);

  useEffect(() => {
    updateStageSliderPosition(sliderPosition);
  }, [sliderPosition, updateStageSliderPosition]);

  const commitSliderPosition = useCallback(() => {
    const nextValue = clampSliderPosition(liveSliderPositionRef.current);
    if (nextValue !== sliderPosition) {
      runTracked(() => updateNodeData(id, { sliderPosition: nextValue }));
    }
  }, [id, runTracked, sliderPosition, updateNodeData]);

  const getSliderPositionFromClientX = useCallback((clientX: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) {
      return 50;
    }

    return clampSliderPosition(((clientX - rect.left) / rect.width) * 100);
  }, []);

  const handleSliderPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    stopCanvasGesture(event);
    updateStageSliderPosition(getSliderPositionFromClientX(event.clientX));
  };

  return (
    <div
      data-testid={`node-${id}`}
      className={getNodeShellClassName({ selected })}
    >
      <NodeResizerPreset
        selected={selected}
        minWidth={minFrameSize.width}
        minHeight={minFrameSize.height}
        maxWidth={MAX_FRAME_WIDTH}
        maxHeight={MAX_FRAME_HEIGHT}
        keepAspectRatio={Boolean(frameAspectRatio)}
        hideVisuals
      />

      <NodeHeader
        variant="floating"
        constrainToNode
        icon={<ArrowLeftRight aria-hidden="true" />}
        title={UI_TEXT.title}
        titleClassName="text-xs font-medium leading-5"
      />

      {selected ? (
        <StableNodeToolbar
          position={Position.Top}
          offset={getEditableImageToolbarOffset}
          hideWhenNodeOffscreen
          hideWhenNodeDragging
        >
          <div
            role="toolbar"
            aria-label="图片对比模式"
            className={`nodrag nopan flex items-center gap-1 p-[5px] ${themeClasses.nodeToolbarPanel}`}
            onPointerDown={stopCanvasGesture}
            onMouseDown={stopCanvasGesture}
          >
            {COMPARE_TOOLS.map(({ mode: option, label, Icon }) => (
              <button
                key={option}
                type="button"
                onClick={(event) => {
                  stopCanvasGesture(event);
                  if (mode !== option) setMode(option);
                }}
                className={`${themeClasses.nodeToolbarButton} h-7 w-7 aria-pressed:border-[var(--accent-violet-muted)] aria-pressed:bg-[var(--accent-violet-soft)] aria-pressed:text-[var(--accent-violet-strong)]`}
                aria-label={label}
                aria-pressed={mode === option}
                title={label}
              >
                <Icon aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>
        </StableNodeToolbar>
      ) : null}

      <Handle
        type="target"
        position={Position.Left}
        id="image1"
        aria-label="图1输入"
        style={{ top: "32%" }}
        className="handle-orb-anchor !w-[18px] !h-[18px] !rounded-full !border-0 !bg-transparent !p-0"
      >
        <span className="handle-orb handle-orb--target">
          <span className="handle-orb__glow" />
          <span className="handle-orb__ring" />
          <span className="handle-orb__dot" />
        </span>
      </Handle>

      <Handle
        type="target"
        position={Position.Left}
        id="image2"
        aria-label="图2输入"
        style={{ top: "70%" }}
        className="handle-orb-anchor !w-[18px] !h-[18px] !rounded-full !border-0 !bg-transparent !p-0"
      >
        <span className="handle-orb handle-orb--target">
          <span className="handle-orb__glow" />
          <span className="handle-orb__ring" />
          <span className="handle-orb__dot" />
        </span>
      </Handle>

      <div
        className="flex min-h-0 flex-1 flex-col"
        style={{ padding: FRAME_PADDING }}
      >
        <div
          ref={stageRef}
          className={`relative min-h-0 flex-1 overflow-hidden rounded-[7px] ${
            hasBothImages
              ? "nodrag nopan select-none"
              : "node-drag-handle cursor-grab active:cursor-grabbing"
          } ${mode === "slider" && hasBothImages ? "cursor-col-resize" : ""}`}
          style={
            {
              "--compare-slider-position": `${sliderPosition}%`,
            } as CSSProperties
          }
          onPointerMove={
            mode === "slider" && hasBothImages
              ? handleSliderPointerMove
              : undefined
          }
          onPointerDown={
            mode === "slider" && hasBothImages
              ? handleSliderPointerMove
              : undefined
          }
          onPointerLeave={
            mode === "slider" && hasBothImages
              ? commitSliderPosition
              : undefined
          }
        >
          {!hasImage1 && !hasImage2 ? (
            <div className="flex h-full select-none flex-col items-center justify-center gap-3 px-6 text-center text-[var(--text-muted)]">
              <ArrowLeftRight
                aria-hidden="true"
                className="h-10 w-10 opacity-40"
                strokeWidth={1.5}
              />
              <p className="text-xs leading-5">
                {UI_TEXT.emptyTitle}
                <br />
                {UI_TEXT.emptyDescription}
              </p>
            </div>
          ) : mode === "slider" && hasBothImages ? (
            <>
              <CanvasImagePreview
                src={connectedImages.image2.imageUrl ?? ""}
                alt={UI_TEXT.image2}
                imageAsset={buildCompareImageAsset(connectedImages.image2)}
                className="absolute inset-0 h-full w-full object-contain"
                draggable={false}
              />
              <div
                className="absolute inset-0 overflow-hidden"
                style={{
                  clipPath:
                    "inset(0 calc(100% - var(--compare-slider-position)) 0 0)",
                }}
              >
                <CanvasImagePreview
                  src={connectedImages.image1.imageUrl ?? ""}
                  alt={UI_TEXT.image1}
                  imageAsset={buildCompareImageAsset(connectedImages.image1)}
                  className="h-full w-full object-contain"
                  draggable={false}
                />
              </div>
              <div
                className="pointer-events-none absolute inset-y-0 w-px bg-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.24)]"
                style={{ left: "var(--compare-slider-position)" }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-black/10 bg-white text-zinc-700 shadow-md"
                style={{
                  left: "clamp(12px, var(--compare-slider-position), calc(100% - 12px))",
                }}
              >
                <ArrowLeftRight className="size-3.5" />
              </span>
            </>
          ) : (
            <div
              className={`relative h-full w-full ${hasBothImages ? "cursor-pointer" : ""}`}
              onClick={hasBothImages ? handleTogglePreview : undefined}
              onPointerDown={hasBothImages ? stopCanvasGesture : undefined}
            >
              <CanvasImagePreview
                src={previewImage.imageUrl ?? ""}
                alt={slotLabel(previewSlot)}
                imageAsset={buildCompareImageAsset(previewImage)}
                className="h-full w-full object-contain"
                draggable={false}
              />

              {hasBothImages ? (
                <button
                  type="button"
                  onPointerDown={stopCanvasGesture}
                  onClick={handleTogglePreview}
                  className="absolute bottom-3 right-3 inline-flex h-7 items-center gap-1.5 rounded-md bg-black/50 px-2 text-[10px] font-medium text-white backdrop-blur-sm transition-colors hover:bg-black/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                  aria-label={`当前${slotLabel(previewSlot)}，切换查看另一张图`}
                  title="切换查看"
                >
                  {slotLabel(previewSlot)}
                  <ArrowLeftRight aria-hidden="true" className="size-3.5" />
                </button>
              ) : (
                <span className="pointer-events-none absolute bottom-3 right-3 select-none whitespace-nowrap rounded-md bg-black/50 px-2 py-1 text-[10px] font-medium leading-none text-white backdrop-blur-sm">
                  {hasImage1 ? UI_TEXT.missingImage2 : UI_TEXT.missingImage1}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}, areNodeContentPropsEqual);
