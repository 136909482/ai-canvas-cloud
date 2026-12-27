import assert from "node:assert/strict";
import test from "node:test";
import type { Node } from "@xyflow/react";
import type { EntourageNodeData } from "@/types";
import { canDuplicateNode, cloneNodeForDuplicate } from "./canvasNodeClipboard";
import { createEntourageNodeData } from "./canvasNodeData";
import { buildManualGenerateNode } from "./canvasNodeCreation";

test("copying a generated image keeps its content and dimensions without inheriting jobs or inputs", () => {
  const source = buildManualGenerateNode(
    "source",
    { x: 10, y: 20 },
    { width: 410, height: 231 },
  );
  const imageAsset = {
    relativePath: "cloud-assets/asset",
    fileName: "generated-id.png",
  };
  Object.assign(source.data, {
    prompt: "一只橘猫",
    customImageName: "小橘",
    generatedImageTitle: "一只橘猫",
    imageUrl: "blob:result",
    imageAsset,
    status: "generating",
    activeTaskId: "busy",
    connectedTextNode: "text",
    referenceSourceOrder: ["reference"],
    maskSourceNodeId: "mask",
  });
  const copy = cloneNodeForDuplicate(source, [source], () => "copy")!;
  assert.equal(copy.type, "generateNode");
  assert.equal(copy.data.customImageName, "小橘");
  assert.equal(copy.data.generatedImageTitle, "一只橘猫");
  assert.deepEqual(copy.data.imageAsset, imageAsset);
  assert.notEqual(copy.data.imageAsset, imageAsset);
  assert.equal(copy.data.imageUrl, "blob:result");
  assert.deepEqual([copy.width, copy.height], [410, 231]);
  assert.equal(copy.data.status, "done");
  assert.equal(copy.data.activeTaskId, null);
  assert.equal(copy.data.connectedTextNode, null);
  assert.deepEqual(copy.data.referenceSourceOrder, []);
  assert.equal(copy.data.maskSourceNodeId, null);
});

test("copying a completed batch result creates an independent image without a preview owner", () => {
  const preview: Node = {
    id: "result",
    type: "generatedPreviewNode",
    position: { x: 10, y: 20 },
    data: {
      imageUrl: "blob:result",
      imageAsset: { relativePath: "cloud-assets/asset" },
      imageWidth: 1280,
      imageHeight: 720,
      prompt: "一只橘猫，高清",
      sourceGenerateNodeId: "source",
      taskId: "task",
    },
  };
  const copy: Node | null = cloneNodeForDuplicate(
    preview,
    [preview],
    (type) => type + "-copy",
  );
  assert.ok(copy);
  assert.equal(copy.type, "imageNode");
  assert.equal(copy.id, "imageNode-copy");
  assert.equal(copy.data.name, "一只橘猫");
  assert.equal(copy.data.imageUrl, preview.data.imageUrl);
  assert.deepEqual(copy.data.imageAsset, preview.data.imageAsset);
  assert.equal(copy.data.imageNaturalWidth, 1280);
  assert.equal(copy.data.taskId, undefined);
  assert.equal(copy.data.sourceGenerateNodeId, undefined);
  assert.equal(
    canDuplicateNode({ ...preview, data: { status: "queued" } }),
    false,
  );
});

test("duplicating an entourage node preserves the rich feature", () => {
  const source = {
    id: "entourage-1",
    type: "entourageNode",
    position: { x: 10, y: 20 },
    data: createEntourageNodeData({ feature: "rich" }),
  } satisfies Node<EntourageNodeData>;

  const duplicate = cloneNodeForDuplicate(
    source,
    [source],
    () => "entourage-2",
  );

  assert.equal(duplicate?.type, "entourageNode");
  assert.equal(duplicate?.data.feature, "rich");
  assert.equal(duplicate?.data.sourceImageNodeId, null);
});

test("duplicating a GPT image node preserves background, with automatic background for older data", () => {
  const source = buildManualGenerateNode(
    "image-1",
    { x: 0, y: 0 },
    { width: 320, height: 240 },
  );
  assert.equal(source.data.background, "auto");
  source.data.background = "transparent";
  assert.equal(
    cloneNodeForDuplicate(source, [source], () => "image-2")?.data.background,
    "transparent",
  );
  delete source.data.background;
  assert.equal(
    cloneNodeForDuplicate(source, [source], () => "image-2")?.data.background,
    "auto",
  );
});

test("duplicating image generation keeps valid output counts and defaults older or invalid nodes to one", () => {
  for (const outputCount of [undefined, 1, 2, 4, 3, 5]) {
    const source = buildManualGenerateNode(
      "image-1",
      { x: 0, y: 0 },
      { width: 320, height: 240 },
    );
    assert.equal(source.data.outputCount, 1);
    source.data.outputCount = outputCount;
    const duplicate = cloneNodeForDuplicate(source, [source], () => "image-2");
    assert.equal(
      duplicate?.data.outputCount,
      outputCount === 2 || outputCount === 4 ? outputCount : 1,
    );
  }
});
