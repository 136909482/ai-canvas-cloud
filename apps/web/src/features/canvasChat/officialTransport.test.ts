import assert from "node:assert/strict";
import test from "node:test";
import { executeOfficialChat } from "./officialTransport.ts";
import type { OfficialChatResponse } from "@ai-canvas-cloud/contracts";
const ready: OfficialChatResponse = {
  request: {
    id: "request",
    projectId: "project",
    modelName: "Chat",
    price: 3,
    status: "ready",
    billingStatus: "reserved",
    hasOutput: false,
  },
  balance: { available: 7, reserved: 3, updatedAt: new Date().toISOString() },
};
const input = () => ({
  model: {
    value: "official:model",
    name: "Chat",
    source: "official" as const,
    price: 3,
    supportsVision: false,
    contextCharacters: 1000,
    maxOutputTokens: 256,
  },
  messages: [{ role: "user" as const, text: "hello" }],
  projectId: "project",
  requestId: "request",
  signal: new AbortController().signal,
  onDelta: () => {},
  onSettlement: () => {},
});
test("official network failure never converts running partial output into a paid user cancellation", async (t) => {
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: unknown, options?: RequestInit) => {
      const path = String(url);
      calls.push(path);
      if (path.endsWith("/official-chat-requests")) {
        assert.equal(JSON.parse(String(options?.body)).expectedPrice, 3);
        return Response.json(ready);
      }
      if (path.endsWith("/stream"))
        return new Response('data: {"type":"delta","text":"partial"}\n\n', {
          headers: { "content-type": "text/event-stream" },
        });
      return Response.json({
        ...ready,
        request: { ...ready.request, status: "running", hasOutput: true },
      });
    },
  );
  await assert.rejects(() => executeOfficialChat(input()), /中断/);
  assert.equal(
    calls.some((path) => path.endsWith("/cancel")),
    false,
  );
});
test("a reservation whose stream did not begin is released, including lost create responses", async (t) => {
  for (const lostCreate of [false, true]) {
    const calls: string[] = [];
    const mock = t.mock.method(globalThis, "fetch", async (url: unknown) => {
      const path = String(url);
      calls.push(path);
      if (path.endsWith("/official-chat-requests")) {
        if (lostCreate) throw new TypeError("network lost");
        return Response.json(ready);
      }
      if (path.endsWith("/stream"))
        return new Response("unavailable", { status: 503 });
      return Response.json(ready);
    });
    await assert.rejects(() => executeOfficialChat(input()));
    assert.equal(calls.filter((path) => path.endsWith("/cancel")).length, 1);
    mock.mock.restore();
  }
});
test("official success reports streamed text and captured settlement", async (t) => {
  const final = {
    ...ready,
    request: {
      ...ready.request,
      status: "succeeded" as const,
      billingStatus: "captured" as const,
      hasOutput: true,
    },
  };
  t.mock.method(globalThis, "fetch", async (url: unknown) =>
    String(url).endsWith("/stream")
      ? new Response(
          'data: {"type":"delta","text":"answer"}\r\n\r\n' +
            `data: ${JSON.stringify({ type: "done", result: final })}\r\n\r\n`,
        )
      : Response.json(ready),
  );
  const settlements: OfficialChatResponse[] = [];
  const deltas: string[] = [];
  assert.equal(
    await executeOfficialChat({
      ...input(),
      onDelta: (text) => deltas.push(text),
      onSettlement: (result) => settlements.push(result),
    }),
    "answer",
  );
  assert.deepEqual(deltas, ["answer"]);
  assert.equal(settlements.at(-1)?.request.billingStatus, "captured");
});
