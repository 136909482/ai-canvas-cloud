import { MAX_UNDO_HISTORY, type CanvasPoint, type ToolMode } from "./runtime";

type DrawingStyle = { color: string; size: number };
export type ShapeTool = Extract<ToolMode, "line" | "rect" | "ellipse">;
export type BrushDrawing = DrawingStyle & {
  tool: "brush";
  segments: { from: CanvasPoint; to: CanvasPoint }[];
};
export type ShapeDrawing = DrawingStyle & {
  tool: ShapeTool;
  from: CanvasPoint;
  to: CanvasPoint;
};
export type Drawing = BrushDrawing | ShapeDrawing;
type DrawingOperation = Drawing | { tool: "clear" };
export type DrawingHistory = {
  operations: DrawingOperation[];
  undoCount: number;
};

export function createDrawingHistory(): DrawingHistory {
  return { operations: [], undoCount: 0 };
}

export function recordDrawing(
  history: DrawingHistory,
  operation: DrawingOperation,
) {
  history.operations.push(operation);
  history.undoCount = Math.min(history.undoCount + 1, MAX_UNDO_HISTORY);
  const expired = history.operations.length - history.undoCount - 1;
  // Once a clear can no longer be undone, its earlier drawings cannot reappear.
  if (history.operations[expired]?.tool === "clear") {
    history.operations.splice(0, expired + 1);
  }
}

export function undoDrawing(history: DrawingHistory) {
  if (history.undoCount === 0) return false;
  history.undoCount -= 1;
  history.operations.pop();
  return true;
}

export function getVisibleDrawings(history: DrawingHistory) {
  const lastClear = history.operations.findLastIndex(
    ({ tool }) => tool === "clear",
  );
  return history.operations
    .slice(lastClear + 1)
    .filter((operation) => operation.tool !== "clear");
}

export function getDrawingPreviewSize(width: number, height: number) {
  const scale = Math.min(1, 1600 / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function clearDrawingCanvas(context: CanvasRenderingContext2D) {
  context.save();
  context.resetTransform();
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  context.restore();
}

export function paintDrawing(
  context: CanvasRenderingContext2D,
  drawing: Drawing,
  segmentOffset = 0,
) {
  context.save();
  context.lineWidth = drawing.size;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = drawing.color;
  context.beginPath();
  if (drawing.tool === "brush") {
    for (const { from, to } of drawing.segments.slice(segmentOffset)) {
      context.moveTo(from.x, from.y);
      context.lineTo(to.x, to.y);
    }
  } else {
    const { from, to } = drawing;
    if (drawing.tool === "line") {
      context.moveTo(from.x, from.y);
      context.lineTo(to.x, to.y);
    } else if (drawing.tool === "rect") {
      context.rect(
        Math.min(from.x, to.x),
        Math.min(from.y, to.y),
        Math.abs(to.x - from.x),
        Math.abs(to.y - from.y),
      );
    } else {
      context.ellipse(
        (from.x + to.x) / 2,
        (from.y + to.y) / 2,
        Math.abs(to.x - from.x) / 2,
        Math.abs(to.y - from.y) / 2,
        0,
        0,
        Math.PI * 2,
      );
    }
  }
  context.stroke();
  context.restore();
}
