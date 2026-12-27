import {
  getImportedImageNodeSize,
  getLegacyImportedImageNodeSize,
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
}

runImageImportRuntimeTests();
