import assert from "node:assert/strict";
import test from "node:test";
import type { Node, Edge } from "@xyflow/react";
import { selectedChatReferences, promptTarget } from "./canvasActions.ts";
const node = (
  id: string,
  type: string,
  data: Record<string, unknown> = {},
  selected = true,
): Node => ({ id, type, data, selected, position: { x: 0, y: 0 } });
test("references are explicit text snapshots and authorized asset IDs, never transient URLs", () => {
  const result = selectedChatReferences([
    node("text", "textNode", { text: "original" }),
    node("image", "imageNode", {
      imageAsset: {
        relativePath: "cloud-assets/123e4567-e89b-42d3-a456-426614174000",
      },
    }),
    node("bad", "imageNode", { imageUrl: "https://provider.example/secret" }),
    node("other", "textNode", { text: "not selected" }, false),
  ]);
  assert.equal(result.references.length, 2);
  assert.equal(result.unsupported, 1);
  assert.equal(result.references[0].text, "original");
  assert.equal(
    result.references[1].assetId,
    "123e4567-e89b-42d3-a456-426614174000",
  );
  assert.doesNotMatch(JSON.stringify(result), /provider.example/);
});
test("prompt replacement requires exactly one generation node without derived text", () => {
  const target = node("target", "generateNode");
  const text = node("source", "textNode", {}, false);
  assert.equal(promptTarget([target, text], [])?.id, "target");
  assert.equal(
    promptTarget([target, node("second", "videoGenerateNode")], []),
    null,
  );
  const edge = { id: "e", source: "source", target: "target" } as Edge;
  assert.equal(promptTarget([target, text], [edge]), null);
  assert.equal(promptTarget([node("text", "textNode")], []), null);
});
