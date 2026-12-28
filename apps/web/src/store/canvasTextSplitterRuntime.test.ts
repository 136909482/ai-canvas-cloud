import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import type { Node } from "@xyflow/react";
import { canvasNodeRegistrations } from "@/features/nodeRegistry/protocol";
import { getSplitterPartsHeight } from "./canvasLayoutGeometry";
import { parseSplitterSeparator, splitText } from "./canvasTextSplitterRuntime";
import { useCanvasStore } from "./useCanvasStore";
import { useHistoryStore } from "./useHistoryStore";

const registration = canvasNodeRegistrations.inlineTextSplitterNode.manual!;
const createNode = (id: string) =>
  registration.build(id, { x: 0, y: 0 }, registration.size);
const getNode = (id: string) =>
  useCanvasStore.getState().nodes.find((node) => node.id === id)!;
const store = useCanvasStore.getState;
const history = useHistoryStore.getState;

function setup(text: string) {
  const source: Node = {
    id: "source",
    type: "textNode",
    data: { text },
    position: { x: 0, y: 0 },
  };
  useCanvasStore.setState({
    nodes: [
      source,
      createNode("split"),
      createNode("first"),
      createNode("last"),
    ],
    edges: [],
  });
  store().onConnect({
    source: "source",
    sourceHandle: "output",
    target: "split",
    targetHandle: "input",
  });
}

function connectPart(index: number, target: string) {
  store().onConnect({
    source: "split",
    sourceHandle: `part-${index}`,
    target,
    targetHandle: "input",
  });
}

afterEach(() => {
  history().clearHistory();
  useCanvasStore.setState({ nodes: [], edges: [] });
});

test("splitter preview and both renderers agree on non-empty segments and preserve whitespace", () => {
  const cases: [string, string, string[]][] = [
    ["*", "甲*  * 乙 *", ["甲", " 乙 "]],
    ["\\n", "甲\n\n乙\n丙", ["甲", "乙", "丙"]],
    ["\\n\\n", "甲\n乙\n\n丙", ["甲\n乙", "丙"]],
    ["\\t", "甲\t乙\t", ["甲", "乙"]],
    ["[.]", "甲[.]乙", ["甲", "乙"]],
    ["*", " * **\n", []],
  ];
  for (const [separator, text, expected] of cases) {
    setup(text);
    assert.deepEqual(
      splitText(text, parseSplitterSeparator(separator)),
      expected,
    );
    store().updateNodeData("split", { separator });
    store().syncInlineTextSplitterParts("split");
    assert.deepEqual(getNode("split").data.parts, expected);
    useCanvasStore.setState({
      nodes: store().nodes.map((node) =>
        node.id === "split"
          ? {
              ...node,
              type: "textSplitterNode",
              data: { ...node.data, outputNodeIds: [] },
            }
          : node,
      ),
    });
    store().syncTextSplitterOutputs("split");
    const outputs = getNode("split").data.outputNodeIds as string[];
    assert.deepEqual(
      outputs.map((id) => getNode(id).data.text),
      expected,
    );
  }
});

test("new splitters start at image card size and fit two-line rows on explicit runs", () => {
  setup("甲*乙*丙");
  assert.deepEqual(
    registration.size,
    canvasNodeRegistrations.generateNode.manual!.size,
  );
  store().syncInlineTextSplitterParts("split");
  assert.equal(getNode("split").height, getSplitterPartsHeight(3));
  assert.ok(getNode("split").height! < registration.size.height);
  store().updateNodeData("source", { text: Array(12).fill("片段").join("*") });
  assert.deepEqual(getNode("split").data.parts, ["甲", "乙", "丙"]);
  store().syncInlineTextSplitterParts("split");
  assert.equal(getNode("split").height, getSplitterPartsHeight(12));
  assert.ok(getNode("split").height! >= 12 * 48);
});

test("a disconnected splitter copy resets the output rows and height, keeping the separator", () => {
  setup(Array(12).fill("片段").join("---"));
  store().updateNodeData("split", { separator: "---" });
  store().syncInlineTextSplitterParts("split");
  store().selectNode("split");
  store().copySelectedNode();
  for (const id of [
    store().duplicateSelectedNode(),
    store().pasteCopiedNode(),
  ]) {
    assert.ok(id);
    const copy = getNode(id);
    assert.equal(copy.height, registration.size.height);
    assert.deepEqual(copy.data.parts, []);
    assert.equal(copy.data.separator, "---");
    assert.equal(copy.data.connectedTextNode, null);
    assert.equal(copy.data.inputText, "");
  }
  assert.equal(getNode("split").height, getSplitterPartsHeight(12));
});

test("editing a segment updates downstream, supports undo, and survives separator and input changes", () => {
  setup("甲*乙");
  store().syncInlineTextSplitterParts("split");
  connectPart(1, "last");
  history().runTracked(() =>
    store().updateNodeData("split", { parts: ["甲", "手改\n第二行"] }),
  );
  assert.equal(getNode("last").data.inputText, "手改\n第二行");
  history().undo();
  assert.equal(getNode("last").data.inputText, "乙");
  history().redo();
  store().updateNodeData("split", { separator: "\\n" });
  const inputEdge = store().edges.find((edge) => edge.target === "split")!;
  store().onEdgesChange([{ type: "remove", id: inputEdge.id }]);
  assert.equal(getNode("split").data.connectedTextNode, null);
  assert.equal(getNode("split").data.inputText, "");
  assert.deepEqual(getNode("split").data.parts, ["甲", "手改\n第二行"]);
  assert.equal(getNode("last").data.inputText, "手改\n第二行");
  assert.equal(store().edges[0].sourceHandle, "part-1");
});

test("re-splitting removes only out-of-range outputs with their undo history and leaves failures intact", () => {
  setup("甲*乙*丙");
  store().syncInlineTextSplitterParts("split");
  connectPart(0, "first");
  connectPart(2, "last");
  store().updateNodeData("source", { text: "***" });
  store().syncInlineTextSplitterParts("split");
  assert.deepEqual(getNode("split").data.parts, ["甲", "乙", "丙"]);
  assert.equal(store().edges.length, 3);
  store().updateNodeData("source", { text: "新甲*新乙" });
  store().onNodesChange([
    {
      type: "dimensions",
      id: "split",
      dimensions: {
        width: registration.size.width,
        height: getSplitterPartsHeight(3),
      },
    },
  ]);
  assert.equal(getNode("split").measured?.height, getSplitterPartsHeight(3));
  history().runTracked(() => store().syncInlineTextSplitterParts("split"));
  assert.equal(getNode("first").data.inputText, "新甲");
  assert.equal(getNode("last").data.connectedTextNode, null);
  assert.deepEqual(
    store().edges.map((edge) => edge.sourceHandle),
    ["output", "part-0"],
  );
  history().undo();
  assert.equal(getNode("last").data.inputText, "丙");
  assert.equal(getNode("split").measured, undefined);
  assert.equal(getNode("split").height, getSplitterPartsHeight(3));
  assert.equal(store().edges.length, 3);
  history().redo();
  assert.equal(getNode("last").data.inputText, "");
});
