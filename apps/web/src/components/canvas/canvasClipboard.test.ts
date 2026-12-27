import assert from "node:assert/strict";
import test from "node:test";
import { getClipboardImageFiles } from "./canvasClipboard.ts";

function transfer(files: File[], items: Partial<DataTransferItem>[] = []) {
  return { files, items } as unknown as DataTransfer;
}

test("external image files take priority without duplicating the item representation", () => {
  const image = new File(["png"], "copied.png", { type: "image/png" });
  const text = new File(["text"], "notes.txt", { type: "text/plain" });
  assert.deepEqual(
    getClipboardImageFiles(
      transfer(
        [image, text],
        [{ kind: "file", type: "image/png", getAsFile: () => image }],
      ),
    ),
    [image],
  );
});

test("image items support application clipboards without a files list", () => {
  const image = new File(["png"], "screenshot.png", { type: "image/png" });
  assert.deepEqual(
    getClipboardImageFiles(
      transfer(
        [],
        [
          { kind: "string", type: "text/html" },
          { kind: "file", type: "image/png", getAsFile: () => null },
          { kind: "file", type: "image/png", getAsFile: () => image },
        ],
      ),
    ),
    [image],
  );
});

test("multiple image files retain order and nonimage clipboards stay untouched", () => {
  const first = new File(["one"], "one.png", { type: "image/png" });
  const second = new File(["two"], "two.jpg", { type: "image/jpeg" });
  assert.deepEqual(getClipboardImageFiles(transfer([first, second])), [
    first,
    second,
  ]);
  assert.deepEqual(getClipboardImageFiles(null), []);
  assert.deepEqual(
    getClipboardImageFiles(
      transfer([], [{ kind: "string", type: "text/plain" }]),
    ),
    [],
  );
});
