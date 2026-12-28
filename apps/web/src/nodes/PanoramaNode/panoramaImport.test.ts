import assert from "node:assert/strict";
import test from "node:test";
import type { Edge, Node } from "@xyflow/react";
import { createStore } from "zustand";
import type { ImportedImageResult } from "@/features/imageImport/runtime";
import { createPanoramaImportStore } from "./panoramaImport";

function setup() {
  const file = new File(["image"], "pano.png", { type: "image/png" });
  const node: Node = {
    id: "pano",
    type: "panoramaNode",
    position: { x: 0, y: 0 },
    data: { imageUrl: null, sourceImageNodeId: null, autoRotate: false },
  };
  const project = createStore<{ activeProjectId: string | null }>(() => ({
    activeProjectId: "project-1",
  }));
  const canvas = createStore<{ nodes: Node[]; edges: Edge[] }>(() => ({
    nodes: [node],
    edges: [],
  }));
  const imported: ImportedImageResult = {
    imageUrl: "https://example.invalid/panorama.png",
    imageAsset: null,
    name: file.name,
    naturalWidth: 1000,
    naturalHeight: 500,
    width: 400,
    height: 200,
  };
  let resolve!: (image: ImportedImageResult) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<ImportedImageResult>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  const signals: AbortSignal[] = [];
  const written: Array<[string, typeof imported]> = [];
  const imports = createPanoramaImportStore({
    projectStore: project,
    canvasStore: canvas,
    isWorkspaceConfigured: () => true,
    importImage: async (receivedFile, configured, projectId, options) => {
      assert.equal(receivedFile, file);
      assert(configured);
      assert.equal(projectId, "project-1");
      assert(options?.deferLibraryEnrollment);
      signals.push(options.signal);
      return promise;
    },
    commitImage: (id, image) => written.push([id, image]),
  });
  return {
    file,
    node,
    project,
    canvas,
    imports,
    imported,
    result: { resolve, reject },
    signals,
    written,
  };
}

test("panorama import commits once and ignores a duplicate while pending", async () => {
  const { imports, node, file, result, imported, signals, written, canvas } =
    setup();
  const pending = imports.getState().importFile(node.id, file);
  await imports.getState().importFile(node.id, file);
  assert(imports.getState().pendingNodeIds.has(node.id));
  assert.equal(signals.length, 1);
  canvas.setState({ nodes: [{ ...node, position: { x: 1, y: 2 } }] });
  assert.equal(signals[0]?.aborted, false);
  result.resolve(imported);
  await pending;
  assert.deepEqual(written, [[node.id, imported]]);
  assert.equal(imports.getState().pendingNodeIds.size, 0);
  canvas.setState({ nodes: [] });
  assert.equal(signals[0]?.aborted, false);
});

test("panorama import stays canceled after switching away and back", async () => {
  const { imports, node, file, result, imported, project, signals, written } =
    setup();
  const pending = imports.getState().importFile(node.id, file);
  project.setState({ activeProjectId: "project-2" });
  project.setState({ activeProjectId: "project-1" });
  assert(signals[0]?.aborted);
  result.resolve(imported);
  await pending;
  assert.deepEqual(written, []);
  assert.equal(imports.getState().pendingNodeIds.size, 0);
});

test("panorama import stays canceled after deleting a node and undoing", async () => {
  const { imports, node, file, result, canvas, signals, written } = setup();
  const pending = imports.getState().importFile(node.id, file);
  canvas.setState({ nodes: [] });
  canvas.setState({ nodes: [node] });
  assert(signals[0]?.aborted);
  result.reject(signals[0]?.reason);
  await pending;
  assert.deepEqual(written, []);
  assert.equal(imports.getState().pendingNodeIds.size, 0);
});

test("panorama import surfaces errors while the target is still available", async () => {
  const { imports, node, file, result, written } = setup();
  const pending = imports.getState().importFile(node.id, file);
  result.reject(new Error("storage unavailable"));
  await assert.rejects(pending, /storage unavailable/);
  assert.deepEqual(written, []);
  assert.equal(imports.getState().pendingNodeIds.size, 0);
});

test("an upstream image cancels an in-progress panorama import", async () => {
  const { imports, node, file, result, imported, canvas, signals, written } =
    setup();
  const pending = imports.getState().importFile(node.id, file);
  canvas.setState({
    nodes: [
      { ...node, data: { ...node.data, sourceImageNodeId: "upstream" } },
      {
        ...node,
        id: "upstream",
        type: "imageNode",
        data: { imageUrl: imported.imageUrl },
      },
    ],
    edges: [{ id: "incoming", source: "upstream", target: node.id }],
  });
  assert(signals[0]?.aborted);
  result.resolve(imported);
  await pending;
  assert.deepEqual(written, []);
});
