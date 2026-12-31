import assert from "node:assert/strict";
import test from "node:test";
import type { CanvasSnapshot } from "@/types";
import {
  createAutosaveTimer,
  hasCanvasEdit,
  hasGraphDeletion,
  isEditingGeometry,
} from "./projectAutosave.ts";

function snapshot(nodeIds: string[], edgeIds: string[] = []): CanvasSnapshot {
  return {
    nodes: nodeIds.map((id, index) => ({
      id,
      type: "textNode",
      position: { x: index * 100, y: 0 },
      data: {},
    })),
    edges: edgeIds.map((id, index) => ({
      id,
      source: nodeIds[index] ?? nodeIds[0] ?? "a",
      target: nodeIds[index + 1] ?? nodeIds[0] ?? "a",
    })),
  };
}

test("detects node and edge deletion for immediate autosave", () => {
  assert.equal(hasGraphDeletion(snapshot(["a"]), snapshot(["a", "b"])), true);
  assert.equal(
    hasGraphDeletion(snapshot(["a", "b"]), snapshot(["a", "b"], ["edge-a-b"])),
    true,
  );
});

test("does not treat additions or updates as deletion", () => {
  assert.equal(hasGraphDeletion(snapshot(["a", "b"]), snapshot(["a"])), false);
  assert.equal(hasGraphDeletion(snapshot(["a"]), snapshot(["a"])), false);
});

test("selection and measurements are transient, while changes to node and edge content are saved", () => {
  const original = snapshot(["a", "b"], ["edge"]);
  const selected = {
    nodes: original.nodes.map((node) => ({
      ...node,
      selected: true,
      measured: { width: 300, height: 200 },
    })),
    edges: original.edges.map((edge) => ({ ...edge, selected: true })),
  };
  assert.equal(hasCanvasEdit(selected, original), false);
  assert.equal(hasCanvasEdit(original, selected), false);
  assert.equal(
    hasCanvasEdit(
      {
        ...selected,
        nodes: selected.nodes.map((node) => ({
          ...node,
          position: { x: 1, y: 2 },
        })),
      },
      selected,
    ),
    true,
  );
  assert.equal(
    hasCanvasEdit(
      {
        ...selected,
        edges: selected.edges.map((edge) => ({ ...edge, sourceHandle: "out" })),
      },
      selected,
    ),
    true,
  );
});

test("finishing a drag or resize commits the final geometry even when only the interaction flag changes", () => {
  const settled = snapshot(["a"]);
  for (const interaction of [{ dragging: true }, { resizing: true }]) {
    const moving = {
      ...settled,
      nodes: [{ ...settled.nodes[0], ...interaction }],
    };
    assert.equal(isEditingGeometry(moving), true);
    assert.equal(isEditingGeometry(settled), false);
    assert.equal(hasCanvasEdit(settled, moving), true);
  }
});

test("continuous edits reach a fixed save deadline and deletion cannot be postponed", async (context) => {
  let now = 0;
  context.mock.method(Date, "now", () => now);
  let saves = 0;
  const timer = createAutosaveTimer(() => {
    saves++;
  }, 15_000);
  try {
    for (now = 0; now <= 15_000; now += 500) timer.schedule();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(saves, 1);
    timer.schedule();
    timer.schedule(0);
    timer.schedule();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(saves, 2);
    timer.schedule(0);
    timer.cancel();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(saves, 2);
  } finally {
    timer.cancel();
  }
});
