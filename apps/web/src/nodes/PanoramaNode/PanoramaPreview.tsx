import { lazy, Suspense, useRef, useState } from "react";
import { Position } from "@xyflow/react";
import { ImageOff, Maximize, RotateCw, Upload } from "lucide-react";
import { StableNodeToolbar } from "@/components/StableNodeToolbar";
import { themeClasses } from "@/styles/themeClasses";
import { getEditableImageToolbarOffset } from "../nodeHeaderStyles";
import type {
  PanoramaViewerHandle,
  PanoramaViewerStatus,
} from "./PanoramaViewer";
import styles from "./PanoramaNode.module.css";

const PanoramaViewer = lazy(() =>
  import("./PanoramaViewer").then((module) => ({
    default: module.PanoramaViewer,
  })),
);
const buttonClass = `${themeClasses.nodeToolbarButton} size-7`;

type PanoramaPreviewProps = {
  imageUrl: string;
  assetPath?: string;
  selected: boolean;
  autoRotate: boolean;
  onToggleAutoRotate: () => void;
  onReplace?: () => void;
  isImporting: boolean;
};

export function PanoramaPreview({
  imageUrl,
  assetPath,
  selected,
  autoRotate,
  onToggleAutoRotate,
  onReplace,
  isImporting,
}: PanoramaPreviewProps) {
  const viewerRef = useRef<PanoramaViewerHandle>(null);
  const [status, setStatus] = useState<PanoramaViewerStatus>("loading");
  const [attempt, setAttempt] = useState(0);
  const ready = status === "ready";
  const error = status === "image-error" || status === "viewer-error";

  return (
    <>
      {selected && (
        <StableNodeToolbar
          position={Position.Top}
          offset={getEditableImageToolbarOffset}
          hideWhenNodeDragging
          hideWhenNodeOffscreen
        >
          <div
            role="toolbar"
            aria-label="全景图片快捷操作"
            className={`nodrag nopan flex items-center gap-1 p-[5px] ${themeClasses.nodeToolbarPanel}`}
          >
            {onReplace && (
              <button
                type="button"
                className={buttonClass}
                aria-label="替换图片"
                title={isImporting ? "正在上传…" : "替换图片"}
                disabled={isImporting}
                onClick={onReplace}
              >
                <Upload className="size-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className={`${buttonClass} ${styles.toggle}`}
              aria-label="自动旋转"
              aria-pressed={autoRotate}
              title="自动旋转"
              disabled={!ready}
              onClick={onToggleAutoRotate}
            >
              <RotateCw className="size-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={buttonClass}
              aria-label="全屏查看"
              title="全屏查看"
              disabled={!ready}
              onClick={() => viewerRef.current?.enterFullscreen()}
            >
              <Maximize className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </StableNodeToolbar>
      )}
      <div className={styles.preview} data-panorama-status={status}>
        {!error && (
          <Suspense fallback={null}>
            <PanoramaViewer
              key={attempt}
              ref={viewerRef}
              imageUrl={imageUrl}
              assetPath={assetPath}
              autoRotate={autoRotate}
              onStatusChange={setStatus}
            />
          </Suspense>
        )}
        {error ? (
          <div className={styles.status}>
            <ImageOff className="size-5" aria-hidden="true" />
            <span role="status">
              {status === "viewer-error"
                ? "无法启动全景查看器"
                : "全景图加载失败"}
            </span>
            <button
              type="button"
              className={`nodrag nopan ${themeClasses.nodeActionButton} ${styles.retry}`}
              onClick={() => {
                setStatus("loading");
                setAttempt((value) => value + 1);
              }}
            >
              重试
            </button>
          </div>
        ) : !ready ? (
          <div className={styles.status} role="status">
            正在加载全景图…
          </div>
        ) : selected ? (
          <span className={styles.gestureHint}>拖动查看 · 滚轮缩放</span>
        ) : null}
      </div>
    </>
  );
}
