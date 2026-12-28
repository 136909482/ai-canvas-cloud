import assert from "node:assert/strict";
import test from "node:test";
import { cutLimits, moveCut, readCropGrid, resizeGrid } from "./grid";

test("crop defaults to four even tiles and repairs invalid or stale cuts", () => {
  const grid = readCropGrid();
  assert.deepEqual(grid, {
    rowCount: 2,
    columnCount: 2,
    horizontalCuts: [0.5],
    verticalCuts: [0.5],
  });
  assert.deepEqual(
    readCropGrid({
      rowCount: NaN,
      columnCount: "3",
      horizontalCuts: [0.2, 0.6],
      verticalCuts: [Infinity],
    }),
    grid,
  );
  assert.deepEqual(
    readCropGrid({ rowCount: 3, horizontalCuts: [0.7, 0.1] }).horizontalCuts,
    [0.1, 0.7],
  );
  assert.deepEqual(
    readCropGrid({ rowCount: 3, horizontalCuts: [-1, 1.2] }).horizontalCuts,
    [0.04, 0.96],
  );
});

test("changing a count replaces only that axis, with one to six segments", () => {
  const grid = readCropGrid({ horizontalCuts: [0.4], verticalCuts: [0.7] });
  assert.equal(resizeGrid(grid, "columnCount", 2), grid);
  assert.equal(resizeGrid(grid, "rowCount", NaN), grid);
  const six = resizeGrid(grid, "rowCount", 12);
  assert.equal(six.rowCount, 6);
  assert.deepEqual(six.horizontalCuts, [1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6]);
  assert.equal(six.verticalCuts, grid.verticalCuts);
  const single = resizeGrid(six, "columnCount", 0);
  assert.equal(single.columnCount, 1);
  assert.deepEqual(single.verticalCuts, []);
  assert.equal(single.horizontalCuts, six.horizontalCuts);
  assert.deepEqual(grid.horizontalCuts, [0.4]);
});

test("a moved cut stays clear of its neighbors and the image edges", () => {
  const grid = readCropGrid({ columnCount: 4, verticalCuts: [0.2, 0.5, 0.7] });
  const { min, max } = cutLimits(grid.verticalCuts, 1);
  assert.equal(min, 0.2 + 0.04);
  assert.equal(max, 0.7 - 0.04);
  assert.deepEqual(moveCut(grid, "verticalCuts", 1, -1).verticalCuts, [
    0.2,
    min,
    0.7,
  ]);
  assert.deepEqual(moveCut(grid, "verticalCuts", 1, 1).verticalCuts, [
    0.2,
    max,
    0.7,
  ]);
  assert.deepEqual(
    moveCut(grid, "horizontalCuts", 0, 0).horizontalCuts,
    [0.04],
  );
  assert.deepEqual(
    moveCut(grid, "horizontalCuts", 0, 1).horizontalCuts,
    [0.96],
  );
  assert.equal(moveCut(grid, "verticalCuts", 1, Infinity), grid);
  assert.equal(moveCut(grid, "verticalCuts", 1, 0.5), grid);
  assert.equal(moveCut(grid, "verticalCuts", 3, 0.3), grid);
  assert.deepEqual(grid.verticalCuts, [0.2, 0.5, 0.7]);
});
