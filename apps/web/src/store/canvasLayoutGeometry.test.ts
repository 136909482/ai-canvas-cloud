import assert from "node:assert/strict";
import test from "node:test";
import type { Node, NodeChange } from "@xyflow/react";
import {
  applyVisualNodeChanges,
  findManualSpawnPosition,
} from "./canvasLayoutGeometry.ts";

function createNode(
  id: string,
  type: string,
  x: number,
  y: number,
  width: number,
  height: number,
): Node {
  return {
    id,
    type,
    position: { x, y },
    width,
    height,
    data: {},
  };
}

function moveGroup(
  groupId: string,
  x: number,
  y: number,
  dragging: boolean,
): NodeChange {
  return {
    id: groupId,
    type: "position",
    position: { x, y },
    dragging,
  };
}

test("moves visual group members during every active drag frame", () => {
  const groupId = "drag-frame-group";
  const nodes = [
    createNode(groupId, "groupNode", 0, 0, 500, 400),
    createNode("member", "textNode", 100, 100, 120, 80),
    createNode("outside", "textNode", 600, 100, 120, 80),
  ];

  const firstFrame = applyVisualNodeChanges(nodes, [
    moveGroup(groupId, 40, 30, true),
  ]);
  assert.deepEqual(firstFrame.find((node) => node.id === "member")?.position, {
    x: 140,
    y: 130,
  });
  assert.deepEqual(firstFrame.find((node) => node.id === "outside")?.position, {
    x: 600,
    y: 100,
  });

  const secondFrame = applyVisualNodeChanges(firstFrame, [
    moveGroup(groupId, 75, 55, true),
  ]);
  assert.deepEqual(secondFrame.find((node) => node.id === "member")?.position, {
    x: 175,
    y: 155,
  });

  const settled = applyVisualNodeChanges(secondFrame, [
    moveGroup(groupId, 75, 55, false),
  ]);
  assert.deepEqual(settled.find((node) => node.id === "member")?.position, {
    x: 175,
    y: 155,
  });
});

test("applies the net displacement of queued group drag frames only once", () => {
  const groupId = "queued-frame-group";
  const nodes = [
    createNode(groupId, "groupNode", 10, 10, 500, 400),
    createNode("queued-member", "textNode", 100, 100, 120, 80),
  ];
  const changes = [
    moveGroup(groupId, 30, 20, true),
    moveGroup(groupId, 60, 40, true),
  ];

  const moved = applyVisualNodeChanges(nodes, changes);
  assert.deepEqual(moved.find((node) => node.id === groupId)?.position, {
    x: 60,
    y: 40,
  });
  assert.deepEqual(
    moved.find((node) => node.id === "queued-member")?.position,
    { x: 150, y: 130 },
  );

  applyVisualNodeChanges(moved, [moveGroup(groupId, 60, 40, false)]);
});

test("resizing a group from the bottom left keeps its contents and right edge fixed", () => {
  const id = "resize-bottom-left";
  const nodes = [
    createNode(id, "groupNode", 100, 100, 800, 400),
    createNode("image", "imageNode", 250, 170, 180, 200),
    createNode("compare", "compareNode", 670, 170, 210, 200),
  ];
  let frame = nodes;
  for (const offset of [40, 100, -40]) {
    frame = applyVisualNodeChanges(frame, [
      { id, type: "position", position: { x: 100 + offset, y: 100 } },
      {
        id,
        type: "dimensions",
        resizing: true,
        setAttributes: true,
        dimensions: { width: 800 - offset, height: 450 },
      },
    ]);
    assert.equal(frame[0].position.x, 100 + offset);
    assert.equal(frame[0].width, 900 - frame[0].position.x);
    assert.deepEqual(frame.slice(1), nodes.slice(1));
  }
});

test("dragging after a resize uses the new bounds and moves selected members only once", () => {
  const id = "resize-then-move";
  const nodes = [
    createNode(id, "groupNode", 100, 100, 500, 400),
    createNode("left", "imageNode", 110, 150, 80, 80),
    createNode("right", "compareNode", 440, 150, 120, 80),
    createNode("selected", "textNode", 300, 150, 90, 80),
  ];
  const resized = applyVisualNodeChanges(nodes, [
    { id, type: "position", position: { x: 200, y: 100 } },
    {
      id,
      type: "dimensions",
      resizing: true,
      setAttributes: true,
      dimensions: { width: 400, height: 400 },
    },
  ]);
  const moved = applyVisualNodeChanges(resized, [
    moveGroup("selected", 325, 165, false),
    moveGroup(id, 225, 115, false),
  ]);
  assert.deepEqual(moved[1].position, nodes[1].position);
  assert.deepEqual(moved[2].position, { x: 465, y: 165 });
  assert.deepEqual(moved[3].position, { x: 325, y: 165 });
});

test("resizing one group does not suppress a simultaneous drag of another group", () => {
  const nodes = [
    createNode("resize", "groupNode", 0, 0, 500, 400),
    createNode("drag", "groupNode", 600, 0, 500, 400),
    createNode("first", "textNode", 100, 100, 120, 80),
    createNode("second", "textNode", 700, 100, 120, 80),
  ];
  const next = applyVisualNodeChanges(nodes, [
    {
      id: "resize",
      type: "dimensions",
      resizing: true,
      setAttributes: true,
      dimensions: { width: 500, height: 480 },
    },
    moveGroup("drag", 625, 15, false),
    { id: "resize", type: "position", position: { x: 0, y: -80 } },
  ]);
  assert.deepEqual(next[2].position, nodes[2].position);
  assert.deepEqual(next[3].position, { x: 725, y: 115 });
});

test("keeps exact manual placement even when the drop overlaps another node", () => {
  const occupiedPosition = { x: 120, y: 80 };
  const size = { width: 240, height: 160 };
  const nodes = [
    createNode(
      "existing",
      "imageNode",
      occupiedPosition.x,
      occupiedPosition.y,
      size.width,
      size.height,
    ),
  ];

  assert.notDeepEqual(
    findManualSpawnPosition(nodes, occupiedPosition, size, "auto"),
    occupiedPosition,
  );
  assert.deepEqual(
    findManualSpawnPosition(nodes, occupiedPosition, size, "exact"),
    occupiedPosition,
  );
});
