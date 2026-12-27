import assert from "node:assert/strict";
import test from "node:test";
import { buildConversationContext } from "./context.ts";
import type {
  ChatConversation,
  ChatExchange,
  ChatModelOption,
} from "./types.ts";
const model: ChatModelOption = {
  value: "custom:test",
  name: "Test",
  source: "custom",
  supportsVision: true,
  contextCharacters: 100,
  maxOutputTokens: 256,
};
const exchange = (text: string): ChatExchange => ({
  id: text,
  text,
  references: [],
  answers: [
    {
      id: text,
      text: "reply",
      modelId: "test",
      modelName: "test",
      source: "custom",
      status: "complete",
    },
  ],
  activeAnswer: 0,
});
const conversation = (exchanges: ChatExchange[]): ChatConversation => ({
  id: "test",
  title: "test",
  updatedAt: 0,
  model: "",
  draft: "",
  references: [],
  exchanges,
});
test("context uses whole recent exchanges and only prefix on regeneration", () => {
  const c = conversation([
    exchange("first"),
    exchange("second"),
    exchange("third"),
  ]);
  assert.deepEqual(
    buildConversationContext(c, 1, model).messages.map((m) => m.text),
    ["first", "reply", "second"],
  );
  const limited = buildConversationContext(c, 2, {
    ...model,
    contextCharacters: 17,
  });
  assert.deepEqual(
    limited.messages.map((m) => m.text),
    ["second", "reply", "third"],
  );
  assert.equal(limited.omitted, 1);
});
test("context rejects incompatible current images and oversize text without truncation", () => {
  const c = conversation([exchange("hello")]);
  c.exchanges[0].references = [
    { id: "img", nodeId: "n", label: "image", kind: "image", assetId: "a" },
  ];
  assert.throws(
    () => buildConversationContext(c, 0, { ...model, supportsVision: false }),
    /不支持/,
  );
  assert.throws(
    () => buildConversationContext(c, 0, { ...model, contextCharacters: 1 }),
    /过多/,
  );
});
test("failed answers are omitted and text references stay user data", () => {
  const c = conversation([exchange("old"), exchange("now")]);
  c.exchanges[0].answers[0].status = "error";
  c.exchanges[1].references = [
    {
      id: "text",
      nodeId: "n",
      label: "reference",
      kind: "text",
      text: "quoted",
    },
  ];
  const result = buildConversationContext(c, 1, model);
  assert.equal(result.omitted, 1);
  assert.equal(result.messages.length, 1);
  assert.match(result.messages[0].text, /quoted/);
});

test("excluded references are preserved in history but excluded from future input", () => {
  const c = conversation([exchange("hello")]);
  c.exchanges[0].references = [
    {
      id: "a",
      nodeId: "n",
      kind: "image",
      label: "deleted image",
      assetId: "asset",
      excludedFromContext: true,
    },
  ];
  assert.deepEqual(
    buildConversationContext(c, 0, { ...model, supportsVision: false })
      .messages[0].imageAssetIds,
    [],
  );
  assert.equal(c.exchanges[0].references.length, 1);
});
