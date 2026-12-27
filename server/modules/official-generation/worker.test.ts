import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import sharp from "sharp";
import { checkProviderResponse } from "./imageAttempts.js";
import type { DbPool } from "../../db/postgres.js";
import {
  createOfficialGenerationWorker,
  parseProviderResult,
  validateImage,
  responseBytes,
} from "./worker.js";

test("relay results accept Gemini final images, Chat image parts and existing Images responses", async () => {
  const bytes = Buffer.from("image");
  const data = bytes.toString("base64");
  const url = `data:image/png;base64,${data}`;
  const gemini = Response.json({
    candidates: [
      {
        content: {
          parts: [
            {
              thought: true,
              inlineData: { mimeType: "image/png", data: "WA==" },
            },
            { text: "not an image" },
            { inline_data: { mime_type: "image/png", data } },
          ],
        },
      },
    ],
  });
  assert.deepEqual(await parseProviderResult(gemini, "generateContent"), bytes);
  for (const message of [
    { images: [{ image_url: { url } }] },
    { content: [{ type: "image_url", image_url: { url } }] },
    { content: `Result ![image](${url})` },
  ]) {
    assert.deepEqual(
      await parseProviderResult(
        Response.json({ choices: [{ message }] }),
        "chat",
      ),
      bytes,
    );
  }
  assert.deepEqual(
    await parseProviderResult(
      Response.json({ data: [{ b64_json: data }] }),
      "generate",
    ),
    bytes,
  );
  await assert.rejects(
    parseProviderResult(
      Response.json({
        id: "chatcmpl-1",
        choices: [{ message: { content: "plain text" } }],
      }),
      "chat",
    ),
    /did not contain/,
  );
  await assert.rejects(
    parseProviderResult(
      Response.json({
        choices: [
          {
            message: {
              images: [{ image_url: { url: "https://127.0.0.1/image" } }],
            },
          },
        ],
      }),
      "chat",
    ),
    /not allowed/,
  );
  await assert.rejects(
    parseProviderResult(Response.json({ candidates: [] }), "generateContent"),
    /未返回生成的图片/,
  );
});

test("a database interruption does not stop scheduled generation polling", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let databaseReady = false;
  let warnings = 0;
  let completedPolls = 0;
  const worker = createOfficialGenerationWorker({
    pool: {
      async query(sql: string) {
        if (sql.includes("site_config_publications") && !databaseReady) {
          throw new Error("Connection terminated unexpectedly");
        }
        if (sql.includes("status='queued'")) completedPolls++;
        return { rows: [] };
      },
    } as unknown as DbPool,
    storage: {
      getObjectBytes: async () => Buffer.alloc(0),
      putObject: async () => {},
      deleteObject: async () => {},
    },
    keyring: { activeVersion: 1, keys: new Map() },
    intervalMs: 10,
    onPollError: () => warnings++,
  });
  t.after(() => worker.stop());

  await worker.start();
  await setImmediate();
  assert.equal(warnings, 1);

  const nextPoll = async () => {
    t.mock.timers.tick(10);
    await setImmediate();
  };
  await nextPoll();
  assert.equal(warnings, 1);

  databaseReady = true;
  await nextPoll();
  assert.equal(completedPolls, 1);

  databaseReady = false;
  await nextPoll();
  assert.equal(warnings, 2);
});

test("channel failure classification protects content refusals and upstream messages", () => {
  for (const [status, payload, reason] of [
    [200, { promptFeedback: { blockReason: "SAFETY" } }, "safety"],
    [200, { choices: [{ finish_reason: "content_filter" }] }, "safety"],
    [
      400,
      { error: { code: "invalid_request_error", message: "secret" } },
      "invalid_request",
    ],
    [401, { error: "secret" }, "authentication"],
    [403, { error: { code: "insufficient_quota" } }, "quota"],
    [429, {}, "rate_limited"],
    [504, {}, "timeout"],
    [500, {}, "upstream"],
    [404, {}, "configuration"],
    [403, { message: "内容审核未通过" }, "safety"],
    [200, { choices: [{}, { finish_reason: "content_filter" }] }, "safety"],
    [
      400,
      {
        error: { message: "This endpoint does not support the selected model" },
      },
      "configuration",
    ],
    [
      422,
      { error: { message: "unsupported parameter: quality" } },
      "configuration",
    ],
    [422, { error: { message: "invalid size" } }, "invalid_request"],
  ] as const)
    assert.throws(() => checkProviderResponse(status, payload), {
      message: reason,
    });
});

test("a valid header does not make truncated bytes a billable image", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC",
    "base64",
  );
  for (const body of [
    Buffer.from([255, 216]),
    png.subarray(0, 8),
    png.subarray(0, 64),
    Buffer.from("RIFF1234WEBP"),
  ])
    await assert.rejects(validateImage(body));
  assert.deepEqual(await validateImage(png), {
    bytes: png,
    mimeType: "image/png",
  });
  await assert.rejects(validateImage(png, "4K"), /resolution/);
});

test("response limits cancel chunked and oversized bodies and release their locks", async () => {
  for (const headers of [
    new Headers(),
    new Headers({ "content-length": "99" }),
  ]) {
    let canceled = false;
    const res = new Response(
      new ReadableStream({
        pull(controller) {
          controller.enqueue(new Uint8Array(3));
        },
        cancel() {
          canceled = true;
        },
      }),
      { headers },
    );
    await assert.rejects(responseBytes(res, 4), /too large/);
    assert.equal(canceled, true);
    assert.equal(res.body?.locked, false);
  }
});

test("result downloads retry only the same GET and release a failed response", async (t) => {
  const url = "https://1.1.1.1/result";
  const calls: string[] = [];
  let canceled = false;
  t.mock.method(
    globalThis,
    "fetch",
    async (target: URL, options: RequestInit) => {
      calls.push((options.method ?? "GET") + " " + target.href);
      return calls.length === 1
        ? new Response(
            new ReadableStream({
              cancel() {
                canceled = true;
              },
            }),
            { status: 503 },
          )
        : new Response(Buffer.from(validPng, "base64"));
    },
  );
  assert.deepEqual(
    await parseProviderResult(Response.json({ data: [{ url }] }), "generate"),
    Buffer.from(validPng, "base64"),
  );
  assert.deepEqual(calls, ["GET " + url, "GET " + url]);
  assert.equal(canceled, true);
});

test("explicit failures take precedence over HTTP 202 and relay job identifiers", async () => {
  for (const [status, body, reason] of [
    [
      202,
      {
        task_id: "abc",
        status: "failed",
        error: { message: "insufficient_quota" },
      },
      "quota",
    ],
    [
      202,
      { jobId: "abc", error: { code: "invalid_api_key" } },
      "authentication",
    ],
    [200, { taskId: "abc", message: "rate limit" }, "rate_limited"],
    [202, { code: "insufficient_quota" }, "quota"],
    [200, { status: "failed", data: { id: 42 } }, "upstream"],
    [200, { job_id: "abc", job: { success: false } }, "upstream"],
    [
      202,
      {
        task_id: "abc",
        data: [{ status: "rejected", error: { code: "invalid_request" } }],
      },
      "invalid_request",
    ],
    [
      202,
      {
        status: "pending",
        task: { state: "failed", error: { message: "内容审核未通过" } },
      },
      "safety",
    ],
  ] as const) {
    await assert.rejects(
      parseProviderResult(Response.json(body, { status }), "generate"),
      { message: reason },
    );
  }
});

test("accepted asynchronous tasks cannot be classified as a safe retry", async () => {
  for (const [status, body] of [
    [202, { data: [{ task_id: "abc", status: "queued" }] }],
    [200, { id: "job", status: "queued" }],
    [202, { task_id: "abc", result: { status: "pending" } }],
    [200, { data: [{ jobId: "accepted" }] }],
    [200, { data: { id: "relay-job" }, code: 0 }],
    [200, { result: { id: 48372 } }],
  ] as const) {
    await assert.rejects(
      parseProviderResult(Response.json(body, { status }), "generate"),
      { message: "timeout" },
    );
  }
  assert.deepEqual(
    await parseProviderResult(
      Response.json({ data: { id: "result", b64_json: validPng } }),
      "generate",
    ),
    Buffer.from(validPng, "base64"),
  );
  await assert.rejects(
    parseProviderResult(
      Response.json({ task_id: "accepted" }, { status: 202 }),
      "generate",
    ),
    { message: "timeout" },
  );
  await assert.rejects(
    parseProviderResult(
      new Response("内容审核未通过", { status: 403 }),
      "generate",
    ),
    { message: "safety" },
  );
});

const validPng =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC";

test("a corrupt 200 download retries the GET, never the generation", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    calls.push((init.method ?? "GET") + " " + url.href);
    return new Response("<html>not ready</html>");
  });
  const url = "https://1.1.1.1/asset";
  await assert.rejects(
    parseProviderResult(Response.json({ data: [{ url }] }), "generate"),
    { message: "download" },
  );
  assert.deepEqual(calls, ["GET " + url, "GET " + url]);
});

test("refusals in structured error details take priority over credentials", () => {
  for (const body of [
    { error: { details: [{ reason: "内容审核未通过" }] } },
    { detail: { message: "content_policy_violation" } },
    { error: { details: [{ reason: "SAFETY" }] } },
    { error: { code: "content_blocked" } },
  ])
    assert.throws(() => checkProviderResponse(403, body), {
      message: "safety",
    });
  assert.doesNotThrow(() =>
    checkProviderResponse(200, { data: [{ revised_prompt: "safety" }] }),
  );
  assert.doesNotThrow(() =>
    checkProviderResponse(200, {
      message: "Safety checks passed",
      data: [{ b64_json: validPng }],
    }),
  );
});

test("21:9 output is accepted at 4K without accepting a smaller wide image", async () => {
  const makePng = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: "white" } })
      .png()
      .toBuffer();
  const wide = await makePng(3840, 1648);
  assert.equal((await validateImage(wide, "4K", "21:9")).mimeType, "image/png");
  assert.equal((await validateImage(wide, "4K", "Auto")).mimeType, "image/png");
  await assert.rejects(validateImage(wide, "4K", "16:9"), /resolution/);
  await assert.rejects(
    validateImage(await makePng(1920, 824), "2K", "21:9"),
    /resolution/,
  );
  await assert.rejects(
    validateImage(await makePng(1024, 440), "1K", "Auto"),
    /resolution/,
  );
  await assert.rejects(
    validateImage(await makePng(2880, 1234), "4K", "21:9"),
    /resolution/,
  );
});
