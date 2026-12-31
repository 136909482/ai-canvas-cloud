import {
  getImportedImageNodeSize,
  getLegacyImportedImageNodeSize,
  getResizedImageBox,
} from "./imageImportSizing.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function runImageImportRuntimeTests() {
  assert(
    JSON.stringify(getImportedImageNodeSize(1600, 900)) ===
      JSON.stringify({ width: 502, height: 283 }),
    "wide images should fit within the 500px content box plus the border",
  );

  assert(
    JSON.stringify(getImportedImageNodeSize(900, 1600)) ===
      JSON.stringify({ width: 283, height: 502 }),
    "tall images should fit within the 500px content box plus the border",
  );

  assert(
    JSON.stringify(getImportedImageNodeSize(32, 128)) ===
      JSON.stringify({ width: 127, height: 502 }),
    "narrow images should preserve the 500px content height plus the border when above the minimum width",
  );

  assert(
    JSON.stringify(getLegacyImportedImageNodeSize(1600, 900)) ===
      JSON.stringify({ width: 512, height: 293 }),
    "older saved upload nodes should be recognized so their extra padding can be removed",
  );

  const image = { imageNaturalWidth: 8749, imageNaturalHeight: 5033 };
  const origin = { x: 410, y: 310 };
  const resized = getResizedImageBox(image, origin, {
    x: 274.6,
    y: 232,
    width: 637.4,
    height: 368,
  });
  assert(
    resized.width === 637 &&
      resized.height === 367 &&
      resized.x + resized.width === 912 &&
      resized.y + resized.height === 600,
    "integer measurements must keep the opposite corner fixed",
  );

  const snapped = getResizedImageBox(
    image,
    origin,
    { ...origin, width: 637, height: 370 },
    true,
  );
  assert(
    snapped.height === 370 &&
      snapped.width === 642 &&
      snapped.x === origin.x &&
      snapped.y === origin.y,
    "snapping the bottom edge should scale the width with the content aspect ratio",
  );

  const fallback = getResizedImageBox({}, origin, {
    ...origin,
    width: 801,
    height: 179.1,
  });
  assert(
    fallback.width === 800 && fallback.height === 180,
    "images without metadata still respect the resize limits",
  );
}

runImageImportRuntimeTests();
