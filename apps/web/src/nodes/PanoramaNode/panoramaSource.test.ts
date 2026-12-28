import assert from "node:assert/strict";
import test from "node:test";
import type { Edge, Node } from "@xyflow/react";
import type { PanoramaNodeData } from "@/types";
import { selectPanoramaSource } from "./panoramaSource";

const input: Edge = {
  id: "edge",
  source: "image",
  target: "panorama",
  targetHandle: "input",
};
const image: Node = {
  id: input.source,
  type: "imageNode",
  position: { x: 0, y: 0 },
  data: { imageUrl: "upstream.png", name: "上游图片" },
};
const data: PanoramaNodeData = {
  sourceImageNodeId: image.id,
  imageUrl: "local.png",
  name: "本地图片",
  autoRotate: false,
};

test("uses the connected image in preference to the node's own image", () => {
  const result = selectPanoramaSource([image], [input], input.target, data);
  assert.equal(result.connected, true);
  assert.equal(result.imageUrl, "upstream.png");
  assert.equal(result.name, "上游图片");
});

test("ignores a retained source ID after the incoming edge is removed", () => {
  const result = selectPanoramaSource([image], [], input.target, data);
  assert.equal(result.connected, false);
  assert.equal(result.imageUrl, "local.png");
  assert.equal(result.name, "本地图片");
  assert.equal(
    selectPanoramaSource([image], [], input.target, { ...data, imageUrl: null })
      .imageUrl,
    "",
  );
});

test("keeps the same cloud source when its preview URL changes", () => {
  const withPreview = (imageUrl: string): Node => ({
    ...image,
    data: {
      ...image.data,
      imageUrl,
      imageAsset: { relativePath: "assets/panorama.png" },
    },
  });
  const result = selectPanoramaSource(
    [withPreview("preview.png")],
    [input],
    input.target,
    data,
  );
  assert.equal(result.assetPath, "assets/panorama.png");
  assert.equal(result.imageUrl, "");
  assert.deepEqual(
    result,
    selectPanoramaSource(
      [withPreview("new-preview.png")],
      [input],
      input.target,
      data,
    ),
  );
});
