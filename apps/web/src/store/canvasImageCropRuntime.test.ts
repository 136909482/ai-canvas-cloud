import assert from "node:assert/strict";
import test, { afterEach, type TestContext } from "node:test";
import type { Node } from "@xyflow/react";
import { moveCut, readCropGrid } from "@/features/imageCrop/grid";
import { platformBridge } from "@/platform";
import { buildImageCropOutputState } from "./canvasImageCropRuntime";
import { cloneNodeForDuplicate } from "./canvasNodeClipboard";
import { buildManualImageCropNode } from "./canvasNodeCreation";
import {
  sanitizeNodeForHistory,
  sanitizeNodeForPersistence,
} from "./canvasSnapshotSanitizers";
import { useCanvasStore } from "./useCanvasStore";
import { useHistoryStore } from "./useHistoryStore";

const store = useCanvasStore.getState;
const history = useHistoryStore.getState;
const cropNode = () =>
  buildManualImageCropNode("crop", { x: 0, y: 0 }, { width: 420, height: 420 });
const getCrop = () => store().nodes.find((node) => node.id === "crop")!;

afterEach(() => {
  history().clearHistory();
  useCanvasStore.setState({ nodes: [], edges: [] });
});

test("crop edits undo together, and a detached duplicate keeps only the grid", () => {
  const crop = cropNode();
  Object.assign(crop.data, {
    sourceImageNodeId: "source",
    outputPreviewNodeIds: ["tile"],
    status: "done",
    lastRunAt: 123,
  });
  const source: Node = {
    id: "source",
    type: "imageNode",
    position: { x: 0, y: 0 },
    data: { imageUrl: "blob:image" },
  };
  useCanvasStore.setState({
    nodes: [source, crop],
    edges: [
      { id: "in", source: "source", target: "crop", targetHandle: "input" },
    ],
  });
  const draft = moveCut(readCropGrid(crop.data), "verticalCuts", 0, 0.7);
  history().runTracked(() =>
    store().updateNodeData("crop", moveCut(draft, "horizontalCuts", 0, 0.3)),
  );
  assert.deepEqual(getCrop().data.outputPreviewNodeIds, ["tile"]);
  history().undo();
  assert.deepEqual(readCropGrid(getCrop().data), readCropGrid());
  history().redo();
  const copy: Node | null = cloneNodeForDuplicate(
    getCrop(),
    store().nodes,
    () => "copy",
  );
  assert.ok(copy);
  assert.equal(copy.type, "imageCropNode");
  assert.deepEqual(copy.data.verticalCuts, [0.7]);
  assert.deepEqual(copy.data.horizontalCuts, [0.3]);
  assert.equal(copy.data.sourceImageNodeId, null);
  assert.equal(copy.data.status, "idle");
  assert.equal(copy.data.lastRunAt, null);
  assert.deepEqual(copy.data.outputPreviewNodeIds, []);
  store().onEdgesChange([{ type: "remove", id: "in" }]);
  assert.equal(getCrop().data.sourceImageNodeId, null);
  assert.deepEqual(getCrop().data.outputPreviewNodeIds, ["tile"]);
});

test("re-cropping reuses results in order and removes only surplus tiles owned by this node", () => {
  const preview = (id: string, owner = "crop"): Node => ({
    id,
    type: "generatedPreviewNode",
    position: { x: 0, y: 0 },
    data: { sourceGenerateNodeId: owner },
  });
  const result = buildImageCropOutputState({
    cropNodeId: "crop",
    nodes: [
      cropNode(),
      preview("keep"),
      preview("remove"),
      preview("other", "elsewhere"),
    ],
    edges: [
      { id: "a", source: "crop", target: "keep" },
      { id: "b", source: "crop", target: "remove" },
      { id: "c", source: "remove", target: "other" },
      { id: "d", source: "keep", target: "other" },
    ],
    existingPreviewIds: ["keep", "remove", "other", "crop"],
    previewResults: [
      {
        row: 0,
        column: 0,
        width: 64,
        height: 32,
        ratio: "2:1",
        imageUrl: "blob:tile",
        imageAsset: null,
      },
    ],
    ...readCropGrid({ rowCount: 1, columnCount: 1 }),
    nextPreviewId: () => assert.fail("the first tile should be reused"),
  });
  assert.deepEqual(result.nodes.map((node) => node.id).sort(), [
    "crop",
    "keep",
    "other",
  ]);
  assert.deepEqual(
    result.edges.map((edge) => edge.id),
    ["a", "d"],
  );
  assert.equal(
    result.nodes.find((node) => node.id === "keep")?.data.imageUrl,
    "blob:tile",
  );
  assert.deepEqual(
    result.nodes.find((node) => node.id === "crop")?.data.outputPreviewNodeIds,
    ["keep"],
  );
});

test("in-progress crops are never restored as a permanently busy node", () => {
  const crop = cropNode();
  crop.data.status = "running";
  assert.equal(sanitizeNodeForHistory(crop).data.status, "idle");
  assert.equal(sanitizeNodeForPersistence(crop).data.status, "idle");
  assert.equal(crop.data.status, "running");
});

function connectCropSource(imageUrl: string, relativePath?: string) {
  const source: Node = {
    id: "src",
    type: "imageNode",
    position: { x: 0, y: 0 },
    data: {
      imageUrl,
      imageAsset: relativePath
        ? { relativePath, thumbnailRelativePath: "cloud-assets/thumb" }
        : null,
    },
  };
  useCanvasStore.setState({ nodes: [source, cropNode()], edges: [] });
  store().onConnect({
    source: "src",
    sourceHandle: "output",
    target: "crop",
    targetHandle: "input",
  });
}

// Record the request mode at the moment src is set, then stop before drawing.
function mockFailedImage(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "Image");
  const requests: { src: string; crossOrigin: string | null }[] = [];
  class FailedImage {
    crossOrigin: string | null = null;
    onerror?: () => void;
    set src(src: string) {
      requests.push({ src, crossOrigin: this.crossOrigin });
      queueMicrotask(() => this.onerror?.());
    }
  }
  Object.defineProperty(globalThis, "Image", {
    configurable: true,
    value: FailedImage,
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "Image", original);
    else Reflect.deleteProperty(globalThis, "Image");
  });
  return requests;
}

test("a crop reads the cloud original through the asset cache and releases the temporary URL on error", async (t) => {
  const requests = mockFailedImage(t);
  const paths: string[] = [];
  t.mock.method(
    platformBridge,
    "loadWorkspaceAssetBlob",
    async (path: string) => {
      paths.push(path);
      return new Blob(["image"], { type: "image/png" });
    },
  );
  const revoke = t.mock.method(URL, "revokeObjectURL");
  connectCropSource(
    "https://storage.example/expired.png",
    "cloud-assets/original",
  );
  await store().runImageCropNode("crop", null);
  assert.deepEqual(paths, ["cloud-assets/original"]);
  assert.equal(requests.length, 1);
  assert.match(requests[0].src, /^blob:/);
  assert.deepEqual(revoke.mock.calls[0].arguments, [requests[0].src]);
  assert.equal(getCrop().data.status, "error");
  assert.deepEqual(getCrop().data.outputPreviewNodeIds, []);
});

test("URL-only crops enable CORS before assigning the source without revoking caller-owned URLs", async (t) => {
  const requests = mockFailedImage(t);
  const revoke = t.mock.method(URL, "revokeObjectURL");
  const remote = "https://storage.example/input.png";
  connectCropSource(remote);
  await store().runImageCropNode("crop", null);
  assert.match(String(getCrop().data.errorMsg), /上传到画布/);
  for (const local of ["blob:original", "data:image/png;base64,aW1hZ2U="]) {
    connectCropSource(local);
    await store().runImageCropNode("crop", null);
  }
  assert.deepEqual(requests, [
    { src: remote, crossOrigin: "anonymous" },
    { src: "blob:original", crossOrigin: null },
    { src: "data:image/png;base64,aW1hZ2U=", crossOrigin: null },
  ]);
  assert.equal(revoke.mock.callCount(), 0);
});

test("a cloud read failure never falls back to the preview or exposes the signed URL", async (t) => {
  const requests = mockFailedImage(t);
  t.mock.method(platformBridge, "loadWorkspaceAssetBlob", async () => {
    throw new Error("https://storage.example/expired.png");
  });
  connectCropSource(
    "https://storage.example/expired.png",
    "cloud-assets/original",
  );
  await store().runImageCropNode("crop", null);
  assert.equal(requests.length, 0);
  assert.match(String(getCrop().data.errorMsg), /云端原图/);
  assert.doesNotMatch(String(getCrop().data.errorMsg), /storage\.example/);
});

test("a changed input discards the pending image load and its error", async (t) => {
  mockFailedImage(t);
  connectCropSource("blob:original");
  const pending = store().runImageCropNode("crop", null);
  assert.equal(getCrop().data.status, "running");
  store().updateNodeData("src", { imageUrl: "blob:replacement" });
  await pending;
  assert.equal(getCrop().data.status, "idle");
  assert.equal(getCrop().data.errorMsg, "");
  assert.deepEqual(getCrop().data.outputPreviewNodeIds, []);
});
