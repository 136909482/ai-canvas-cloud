import assert from "node:assert/strict";
import test from "node:test";
import { readChatResponse } from "./chatProtocol.ts";
function stream(text: string, chunkSize = 1) {
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += chunkSize)
          controller.enqueue(bytes.slice(i, i + chunkSize));
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}
const delta = (text: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\r\n\r\n`;
test("chat stream preserves split UTF8 and CRLF and awaits output", async () => {
  const received: string[] = [];
  assert.equal(
    await readChatResponse(
      stream(
        ": heartbeat\r\n\r\n" + delta("琨哥你好") + "data: [DONE]\r\n\r\n",
      ),
      async (text) => {
        received.push(text);
      },
    ),
    "琨哥你好",
  );
  assert.deepEqual(received, ["琨哥你好"]);
});
test("unfinished, filtered, empty and aborted answers fail", async () => {
  await assert.rejects(
    () => readChatResponse(stream(delta("partial")), () => {}),
    /中断/,
  );
  await assert.rejects(
    () =>
      readChatResponse(
        stream(
          delta("partial") +
            'data: {"choices":[{"finish_reason":"content_filter"}]}\n\n',
        ),
        () => {},
      ),
    /完成/,
  );
  await assert.rejects(
    () => readChatResponse(stream("data: [DONE]\n\n"), () => {}),
    /可用/,
  );
  await assert.rejects(() =>
    readChatResponse(stream(delta("partial")), () => {}, AbortSignal.abort()),
  );
});
test("JSON fallback and explicit finish work", async () => {
  assert.equal(
    await readChatResponse(
      Response.json({ choices: [{ message: { content: "answer" } }] }),
      () => {},
    ),
    "answer",
  );
  assert.equal(
    await readChatResponse(
      stream(
        delta("answer") + 'data: {"choices":[{"finish_reason":"stop"}]}\n\n',
      ),
      () => {},
    ),
    "answer",
  );
  await assert.rejects(
    () =>
      readChatResponse(
        Response.json({ error: { message: "secret" } }),
        () => {},
      ),
    /模型服务返回错误/,
  );
});
