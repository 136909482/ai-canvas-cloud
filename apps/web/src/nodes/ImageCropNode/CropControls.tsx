import { useState, type SyntheticEvent } from "react";
import { Position } from "@xyflow/react";
import {
  ArrowUp,
  Columns3,
  Crop,
  Loader2,
  Maximize,
  RotateCcw,
  Rows3,
  X,
} from "lucide-react";
import { StableNodeToolbar } from "@/components/StableNodeToolbar";
import panel from "@/components/CanvasGenerationBar.module.css";
import { GenerationPromptDialog } from "@/features/canvasGeneration/GenerationPromptDialog";
import {
  MAX_IMAGE_CROP_SEGMENTS,
  MIN_IMAGE_CROP_SEGMENTS,
  readCropGrid,
  resizeGrid,
  type CropGrid,
} from "@/features/imageCrop/grid";
import { themeClasses } from "@/styles/themeClasses";
import { InlineSelect } from "../InlineSelect";
import { getEditableImageToolbarOffset } from "../nodeHeaderStyles";
import { CropStage, type CropSource, type GridControls } from "./CropStage";
import styles from "./ImageCropNode.module.css";

const stopGesture = (event: SyntheticEvent) => event.stopPropagation();
const toolbarButton = `${themeClasses.nodeToolbarButton} h-7 w-7`;

const axes = (["rowCount", "columnCount"] as const).map((key) => {
  const Icon = key === "rowCount" ? Rows3 : Columns3;
  const unit = key === "rowCount" ? "行" : "列";
  const options = Array.from(
    { length: MAX_IMAGE_CROP_SEGMENTS - MIN_IMAGE_CROP_SEGMENTS + 1 },
    (_, i) => {
      const value = String(MIN_IMAGE_CROP_SEGMENTS + i);
      const label = `${value} ${unit}`;
      return {
        value,
        label,
        title: label,
        icon: <Icon aria-hidden="true" className="size-3.5 shrink-0" />,
      };
    },
  );
  return { key, label: unit + "数", options };
});

function GridPickers({ grid, onChange, disabled }: GridControls) {
  return (
    <div className={styles.pickers}>
      {axes.map(({ key, label, options }) => (
        <InlineSelect
          key={key}
          appearance="ghost"
          menuPlacement="top"
          menuClassName="w-28"
          ariaLabel={label}
          options={options}
          disabled={disabled}
          stopCanvasGesture={stopGesture}
          value={String(grid[key])}
          onChange={(value) => onChange(resizeGrid(grid, key, Number(value)))}
        />
      ))}
    </div>
  );
}

function ResetCuts({ grid, onChange, disabled }: GridControls) {
  const even = readCropGrid({
    rowCount: grid.rowCount,
    columnCount: grid.columnCount,
  });
  const changed =
    grid.horizontalCuts.some((cut, i) => cut !== even.horizontalCuts[i]) ||
    grid.verticalCuts.some((cut, i) => cut !== even.verticalCuts[i]);
  return (
    <button
      type="button"
      title="恢复均分"
      aria-label="恢复均分"
      className={toolbarButton}
      disabled={disabled || !changed}
      onClick={() => onChange(even)}
    >
      <RotateCcw className="size-3.5" />
    </button>
  );
}

type CropToolbarsProps = GridControls & {
  id: string;
  hasSource: boolean;
  outputCount: number;
  error: string;
  onExpand: () => void;
  onRun: () => void;
};

export function CropToolbars({
  id,
  hasSource,
  outputCount,
  error,
  onExpand,
  onRun,
  ...controls
}: CropToolbarsProps) {
  const { grid, disabled: running } = controls;
  const count = grid.rowCount * grid.columnCount;
  const action = running ? "正在裁切" : outputCount ? "重新裁切" : "运行裁切";
  const status = running
    ? "正在裁切"
    : hasSource
      ? `预计 ${count} 张`
      : "等待图片";
  return (
    <>
      {hasSource && (
        <StableNodeToolbar
          position={Position.Top}
          offset={getEditableImageToolbarOffset}
          hideWhenNodeDragging
          hideWhenNodeOffscreen
        >
          <div
            role="toolbar"
            aria-label="图像裁切快捷操作"
            className={`nodrag nopan flex items-center gap-1 p-[5px] ${themeClasses.nodeToolbarPanel}`}
          >
            <ResetCuts {...controls} />
            <button
              type="button"
              title="放大调整切线"
              aria-label="放大调整切线"
              className={toolbarButton}
              disabled={running}
              onClick={onExpand}
            >
              <Maximize className="size-3.5" />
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
          aria-label="图像裁切设置"
          className={`${panel.panel} ${panel.enter} ${styles.bar}`}
          onPointerDown={stopGesture}
          onMouseDown={stopGesture}
          onClick={stopGesture}
          onKeyDown={stopGesture}
        >
          <div className={styles.controls}>
            <GridPickers {...controls} />
            <span role="status" className={styles.status}>
              {status}
            </span>
            <button
              type="button"
              data-testid={`run-image-crop-${id}`}
              className={`${themeClasses.nodeToolbarButton} ${panel.submit}`}
              disabled={!hasSource || running}
              onClick={onRun}
              aria-label={action}
              title={
                hasSource ? `${action}，输出 ${count} 张图片` : "请先连接图片"
              }
            >
              {running ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <ArrowUp className="size-5" strokeWidth={2.25} />
              )}
            </button>
          </div>
          {hasSource && error && (
            <p role="alert" className={`${panel.status} px-2 text-red-500`}>
              {error}
            </p>
          )}
        </section>
      </StableNodeToolbar>
    </>
  );
}

export function CropDialog({
  source,
  grid,
  onChange,
  onClose,
}: {
  source: CropSource;
  grid: CropGrid;
  onChange: (grid: CropGrid) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(grid);
  const controls = { grid: draft, onChange: setDraft };
  return (
    <GenerationPromptDialog
      ariaLabel="放大调整切线"
      onClose={onClose}
      initialFocusSelector="[data-close]"
    >
      <section className={panel.panel} data-expanded="true">
        <header className="flex items-center gap-2">
          <Crop className="size-4 text-[var(--text-muted)]" />
          <h2 className="text-sm font-medium">图像裁切</h2>
          <span className="min-w-0 flex-1 truncate text-xs text-[var(--text-muted)]">
            {source.alt}
          </span>
          <ResetCuts {...controls} />
          <button
            type="button"
            aria-label="关闭"
            title="关闭"
            data-close
            className={toolbarButton}
            onClick={onClose}
          >
            <X className="size-4" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-hidden rounded-lg bg-[var(--control-bg)]">
          <CropStage source={source} {...controls} />
        </div>
        <footer className={`${styles.controls} flex-wrap`}>
          <GridPickers {...controls} />
          <span className={styles.status}>
            预计 {draft.rowCount * draft.columnCount} 张
          </span>
          <div className="ml-auto flex gap-2 text-xs">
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
              onClick={() => {
                if (draft !== grid) onChange(draft);
                onClose();
              }}
            >
              应用切线
            </button>
          </div>
        </footer>
      </section>
    </GenerationPromptDialog>
  );
}
