import assert from "node:assert/strict";
import test from "node:test";
import {
  createDrawingHistory,
  getDrawingPreviewSize,
  getVisibleDrawings,
  recordDrawing,
  undoDrawing,
  type ShapeDrawing,
} from "./drawing.ts";
import { MAX_UNDO_HISTORY } from "./runtime.ts";

const line: ShapeDrawing = {
  tool: "line",
  from: { x: 120, y: 125 },
  to: { x: 4000, y: 2800 },
  size: 15,
  color: "#3b82f6",
};

test("large image layers have a bounded preview without changing drawing coordinates", () => {
  assert.deepEqual(getDrawingPreviewSize(4962, 3508), {
    width: 1600,
    height: 1131,
  });
  assert.deepEqual(getDrawingPreviewSize(3508, 4962), {
    width: 1131,
    height: 1600,
  });
  assert.deepEqual(getDrawingPreviewSize(640, 480), {
    width: 640,
    height: 480,
  });
});

test("undoing a clear restores the original drawings", () => {
  const history = createDrawingHistory();
  recordDrawing(history, line);
  recordDrawing(history, { tool: "clear" });
  assert.deepEqual(getVisibleDrawings(history), []);
  assert.equal(undoDrawing(history), true);
  assert.deepEqual(getVisibleDrawings(history), [line]);
});

test("the undo limit preserves older strokes and releases drawings behind expired clears", () => {
  const history = createDrawingHistory();
  for (let index = 0; index <= MAX_UNDO_HISTORY; index += 1) {
    recordDrawing(history, line);
  }
  assert.equal(getVisibleDrawings(history).length, MAX_UNDO_HISTORY + 1);
  for (let index = 0; index < MAX_UNDO_HISTORY; index += 1) {
    assert.equal(undoDrawing(history), true);
  }
  assert.equal(undoDrawing(history), false);
  assert.deepEqual(getVisibleDrawings(history), [line]);

  recordDrawing(history, { tool: "clear" });
  for (let index = 0; index < MAX_UNDO_HISTORY; index += 1) {
    recordDrawing(history, line);
  }
  assert.equal(history.operations.length, MAX_UNDO_HISTORY);
  assert.equal(getVisibleDrawings(history).length, MAX_UNDO_HISTORY);
});
