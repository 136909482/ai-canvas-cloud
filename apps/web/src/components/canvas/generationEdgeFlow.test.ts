import assert from "node:assert/strict";
import test from "node:test";
import {
  getGeneratingImageNodeIds,
  shouldShowGenerationEdgeFlow,
} from "./generationEdgeFlow.ts";

test("only actively generating image operations receive flow, independent of selection", () => {
  const nodes = [
    "generateNode",
    "imageEditNode",
    "entourageNode",
    "interiorRefurnishNode",
    "videoGenerateNode",
    "textNode",
    "generatedPreviewNode",
  ].map((type) => ({ id: type, type, data: { status: "generating" } }));
  assert.deepEqual(
    [...getGeneratingImageNodeIds(nodes)],
    ["generateNode", "imageEditNode", "entourageNode", "interiorRefurnishNode"],
  );
  for (const status of ["idle", "queued", "done", "error"]) {
    assert.equal(
      getGeneratingImageNodeIds([
        { id: "image", type: "generateNode", data: { status } },
      ]).size,
      0,
    );
  }
});

test("flow follows all incoming edges toward the generating node and excludes outgoing or hidden edges", () => {
  const targets = new Set(["generating"]);
  assert.equal(
    shouldShowGenerationEdgeFlow(
      { source: "reference", target: "generating" },
      targets,
      true,
    ),
    true,
  );
  assert.equal(
    shouldShowGenerationEdgeFlow(
      { source: "text", target: "generating" },
      targets,
      true,
    ),
    true,
  );
  assert.equal(
    shouldShowGenerationEdgeFlow(
      { source: "generating", target: "result" },
      targets,
      true,
    ),
    false,
  );
  assert.equal(
    shouldShowGenerationEdgeFlow(
      { source: "reference", target: "generating", hidden: true },
      targets,
      true,
    ),
    false,
  );
  assert.equal(
    shouldShowGenerationEdgeFlow(
      { source: "reference", target: "generating" },
      targets,
      false,
    ),
    false,
  );
});
