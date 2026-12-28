import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { Globe, Upload } from "lucide-react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { getClipboardImageFiles } from "@/components/canvas/canvasClipboard";
import { shouldIgnoreCanvasPaste } from "@/components/canvas/canvasDomUtils";
import { importImageFile } from "@/features/imageImport/runtime";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import { useHistoryStore } from "@/store/useHistoryStore";
import { useProjectStore } from "@/store/useProjectStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import type { AppNodeProps } from "@/types";
import { recordComponentRender } from "@/utils/performanceDiagnostics";
import emptyStyles from "../GenerateNode/ImageNodeEmptyState.module.css";
import { areNodeContentPropsEqual } from "../nodePropComparators";
import { NodeHeader, NodeResizerPreset } from "../nodeShell";
import {
  getNodeShellClassName,
  IMAGE_CARD_CONTENT_CLASS,
} from "../nodeShellClassName";
import { PanoramaPreview } from "./PanoramaPreview";
import { createPanoramaImportStore } from "./panoramaImport";
import { selectPanoramaSource } from "./panoramaSource";
import styles from "./PanoramaNode.module.css";

const panoramaImports = createPanoramaImportStore({
  projectStore: useProjectStore,
  canvasStore: useCanvasStore,
  isWorkspaceConfigured: () =>
    useSettingsStore.getState().runtime.workspaceConfigured,
  importImage: importImageFile,
  commitImage: (id, { imageUrl, imageAsset, name }) => {
    useHistoryStore.getState().runTracked(() => {
      useCanvasStore
        .getState()
        .updateNodeData(id, { imageUrl, imageAsset, name });
    });
  },
});

export const PanoramaNode = memo(function PanoramaNode({
  id,
  data,
  selected,
}: AppNodeProps<"panoramaNode">) {
  recordComponentRender("PanoramaNode");
  const { assetPath, imageUrl, name, connected } = useCanvasStore(
    useShallow((state) =>
      selectPanoramaSource(state.nodes, state.edges, id, data),
    ),
  );
  const hasImage = Boolean(assetPath || imageUrl);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isImporting = useStore(panoramaImports, (state) =>
    state.pendingNodeIds.has(id),
  );
  const [isDropTarget, setIsDropTarget] = useState(false);

  const handleFile = useCallback(
    async (file: File) => {
      if (connected || panoramaImports.getState().pendingNodeIds.has(id))
        return;
      const notify = useFeedbackStore.getState().notify;
      if (!file.type.startsWith("image/")) {
        notify({ tone: "warning", title: "请选择图片文件" });
        return;
      }

      try {
        await panoramaImports.getState().importFile(id, file);
      } catch (error) {
        notify({
          tone: "error",
          title: "全景图上传失败",
          message: error instanceof Error ? error.message : "请稍后重试",
        });
      }
    },
    [id, connected],
  );

  useEffect(() => {
    if (!selected || hasImage || isImporting) return;
    const paste = (event: ClipboardEvent) => {
      if (shouldIgnoreCanvasPaste(event)) return;
      const file = getClipboardImageFiles(event.clipboardData)[0];
      if (!file) return;
      event.preventDefault();
      void handleFile(file);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [handleFile, hasImage, isImporting, selected]);

  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const autoRotate = data.autoRotate === true;

  return (
    <div
      data-testid={`node-${id}`}
      className={getNodeShellClassName({ selected })}
      data-panorama-drop-target={
        !connected && isDropTarget ? "true" : undefined
      }
      onDragOver={(event) => {
        if (connected || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = isImporting ? "none" : "copy";
        setIsDropTarget(!isImporting);
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setIsDropTarget(false);
        }
      }}
      onDrop={(event) => {
        setIsDropTarget(false);
        const file = event.dataTransfer.files[0];
        if (connected || !file) return;
        event.preventDefault();
        event.stopPropagation();
        void handleFile(file);
      }}
    >
      <NodeHeader
        variant="floating"
        constrainToNode
        icon={<Globe />}
        title={name || "全景图片"}
        titleClassName="text-xs font-medium leading-5"
        right={<span className={styles.badge}>360°</span>}
      />
      <NodeResizerPreset
        selected={selected}
        minWidth={200}
        minHeight={140}
        maxWidth={1200}
        maxHeight={800}
        hideVisuals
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
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        aria-label="选择全景图片文件"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void handleFile(file);
        }}
      />
      <div className={IMAGE_CARD_CONTENT_CLASS}>
        {hasImage ? (
          <PanoramaPreview
            key={assetPath ? `asset:${assetPath}` : imageUrl}
            assetPath={assetPath}
            imageUrl={imageUrl}
            selected={selected}
            autoRotate={autoRotate}
            onToggleAutoRotate={() => {
              useHistoryStore.getState().runTracked(() => {
                useCanvasStore
                  .getState()
                  .updateNodeData(id, { autoRotate: !autoRotate });
              });
            }}
            onReplace={connected ? undefined : openFilePicker}
            isImporting={isImporting}
          />
        ) : (
          <div className={`${emptyStyles.emptyState} ${styles.empty}`}>
            <Globe className={emptyStyles.icon} aria-hidden="true" />
            <span className={emptyStyles.hint}>拖入或连接 360° 全景图</span>
            <button
              type="button"
              className={`nodrag nopan ${emptyStyles.uploadButton}`}
              onClick={openFilePicker}
              disabled={isImporting}
            >
              <Upload className="size-3.5" aria-hidden="true" />
              {isImporting ? "正在上传…" : "上传图片"}
            </button>
            <span className={styles.emptyHint}>
              建议使用 2:1 图片，也可直接粘贴
            </span>
          </div>
        )}
        {!connected && isDropTarget && (
          <div className={styles.dropOverlay}>松开以上传全景图</div>
        )}
      </div>
    </div>
  );
}, areNodeContentPropsEqual);
