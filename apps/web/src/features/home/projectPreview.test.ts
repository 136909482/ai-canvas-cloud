import assert from "node:assert/strict";
import test from "node:test";
import { layoutProjectPreview } from "./projectPreview.ts";

function image(id: string, x: number, y: number) {
  return {
    id,
    nodeType: "imageNode",
    x,
    y,
    width: 320,
    height: 180,
    assetId: id,
  };
}

test("project preview keeps empty canvases blank and preserves relative positions", () => {
  assert.deepEqual(layoutProjectPreview([]), []);
  const [a, b] = layoutProjectPreview([
    image("a", -600, -300),
    { ...image("b", 100, 50), nodeType: "textNode", assetId: null },
  ]);
  assert(parseFloat(a.style.left) < parseFloat(b.style.left));
  assert(parseFloat(a.style.top) < parseFloat(b.style.top));
});

test("distant and overlapping images remain visible with four distinct assets at most", () => {
  const preview = layoutProjectPreview([
    image("a", 0, 0),
    { ...image("a", 0, 10), id: "copy" },
    image("b", 0, 0),
    image("c", 0, 5),
    image("d", 10000, 10000),
    image("e", 5000, 5000),
  ]);
  assert.deepEqual(
    preview.map(({ node }) => node.assetId),
    ["a", "b", "c", "d"],
  );
  const rects = preview.map(({ style }) => ({
    x: parseFloat(style.left),
    y: parseFloat(style.top),
    w: parseFloat(style.width),
    h: parseFloat(style.height),
  }));
  for (const a of rects) {
    assert(a.w >= 30 && a.h >= 30);
    assert(a.x >= 0 && a.x + a.w <= 100.001);
    assert(a.y >= 0 && a.y + a.h <= 100.001);
    for (const b of rects) {
      if (a === b) continue;
      assert(
        a.x + a.w <= b.x ||
          b.x + b.w <= a.x ||
          a.y + a.h <= b.y ||
          b.y + b.h <= a.y,
      );
    }
  }
});
