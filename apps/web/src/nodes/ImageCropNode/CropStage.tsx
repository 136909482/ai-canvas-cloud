import { useState, type PointerEvent } from "react";
import { CanvasImagePreview } from "@/components/CanvasImagePreview";
import {
  cutLimits,
  moveCut,
  type CropGrid,
  type CutAxis,
} from "@/features/imageCrop/grid";
import type { WorkspaceImageAsset } from "@/types";
import styles from "./ImageCropNode.module.css";

export type CropSource = {
  url: string;
  alt: string;
  asset?: WorkspaceImageAsset | null;
};

export type GridControls = {
  grid: CropGrid;
  onChange: (grid: CropGrid) => void;
  disabled?: boolean;
};

function CutLine({
  grid,
  axis,
  index,
  disabled,
  onChange,
}: GridControls & {
  axis: CutAxis;
  index: number;
}) {
  const vertical = axis === "verticalCuts";
  const value = grid[axis][index];
  const { min, max } = cutLimits(grid[axis], index);
  const [drag, setDrag] = useState<{
    pointerId: number;
    start: number;
    span: number;
    position: number;
  } | null>(null);
  const position = drag?.position ?? value;
  const percent = position * 100;
  const coordinate = (event: PointerEvent) =>
    vertical ? event.clientX : event.clientY;
  const positionAt = (event: PointerEvent) => {
    if (!drag) return value;
    const offset = (coordinate(event) - drag.start) / drag.span;
    return Math.min(max, Math.max(min, value + offset));
  };
  const commit = (next: number) => {
    const changed = moveCut(grid, axis, index, next);
    if (changed !== grid) onChange(changed);
  };

  return (
    <button
      type="button"
      role="slider"
      aria-label={`调整第 ${index + 1} 条${vertical ? "纵" : "横"}向切线`}
      aria-orientation={vertical ? "horizontal" : "vertical"}
      aria-valuemin={min * 100}
      aria-valuemax={max * 100}
      aria-valuenow={percent}
      aria-valuetext={`${Math.round(percent)}%`}
      disabled={disabled}
      className={`nodrag nopan ${styles.line} ${vertical ? styles.vertical : styles.horizontal}`}
      style={vertical ? { left: `${percent}%` } : { top: `${percent}%` }}
      data-dragging={Boolean(drag)}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || disabled) return;
        event.stopPropagation();
        event.preventDefault();
        // Use screen pixels for both values so the canvas zoom cancels out.
        const rect = event.currentTarget.parentElement!.getBoundingClientRect();
        const span = vertical ? rect.width : rect.height;
        if (!span) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({
          pointerId: event.pointerId,
          start: coordinate(event),
          span,
          position: value,
        });
      }}
      onPointerMove={(event) => {
        if (drag?.pointerId !== event.pointerId) return;
        setDrag({ ...drag, position: positionAt(event) });
      }}
      onPointerUp={(event) => {
        if (drag?.pointerId !== event.pointerId) return;
        setDrag(null);
        commit(positionAt(event));
      }}
      onLostPointerCapture={() => setDrag(null)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 0.05 : 0.01;
        let next: number;
        if (event.key === "Home") next = min;
        else if (event.key === "End") next = max;
        else if (event.key === (vertical ? "ArrowLeft" : "ArrowUp"))
          next = value - step;
        else if (event.key === (vertical ? "ArrowRight" : "ArrowDown"))
          next = value + step;
        else return;
        event.preventDefault();
        event.stopPropagation();
        commit(next);
      }}
    >
      <span className={styles.grip} />
      {drag && (
        <span
          className={styles.position}
          style={{
            transform: `translate${vertical ? "X" : "Y"}(${50 - percent}%)`,
          }}
        >
          {Math.round(percent)}%
        </span>
      )}
    </button>
  );
}

export function CropStage({
  source,
  ...controls
}: GridControls & { source: CropSource }) {
  const [ratio, setRatio] = useState<number>();
  return (
    <div className={styles.viewport}>
      <div
        className={styles.stage}
        style={
          ratio
            ? { width: `min(100%, ${ratio * 100}cqh)`, aspectRatio: ratio }
            : { width: "100%", height: "100%" }
        }
        onLoadCapture={(event) => {
          const image = event.target;
          if (image instanceof HTMLImageElement && image.naturalHeight) {
            setRatio(image.naturalWidth / image.naturalHeight);
          }
        }}
      >
        <CanvasImagePreview
          src={source.url}
          alt={source.alt}
          imageAsset={source.asset}
          className="absolute inset-0 h-full w-full object-contain"
          draggable={false}
        />
        {ratio &&
          (["verticalCuts", "horizontalCuts"] as const).map((axis) =>
            controls.grid[axis].map((_, index) => (
              <CutLine
                key={axis + index}
                {...controls}
                axis={axis}
                index={index}
              />
            )),
          )}
      </div>
    </div>
  );
}
