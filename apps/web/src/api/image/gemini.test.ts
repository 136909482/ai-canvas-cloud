import assert from "node:assert/strict";
import test from "node:test";
import { buildGeminiImageUrl, generateWithGemini } from "./gemini.ts";

const params = {
  apiUrl: "https://relay.example/gateway/v1/",
  apiKey: "test-key",
  model: "gemini-nano-banana-3",
  prompt: "参考第二张图的风格，重绘第一张图",
  referenceImageUrls: [
    "data:image/png;base64,AAAA",
    "data:image/jpeg;base64,BBBB",
  ],
  ratio: "Auto",
  resolution: "2K",
};

test("Gemini uses the configured relay and sends two ordered references at 2K with automatic framing", async (t) => {
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (url: URL, init: RequestInit) => {
      assert.equal(
        String(url),
        "https://relay.example/gateway/v1beta/models/gemini-nano-banana-3:generateContent",
      );
      assert.equal(init.method, "POST");
      assert.equal(
        new Headers(init.headers).get("authorization"),
        "Bearer test-key",
      );
      const body = JSON.parse(String(init.body));
      assert.deepEqual(body.contents, [
        {
          role: "user",
          parts: [
            { text: params.prompt },
            { inlineData: { mimeType: "image/png", data: "AAAA" } },
            { inlineData: { mimeType: "image/jpeg", data: "BBBB" } },
          ],
        },
      ]);
      assert.deepEqual(body.generationConfig.imageConfig, { imageSize: "2K" });
      assert.ok(body.generationConfig.responseModalities.includes("IMAGE"));
      return Response.json({
        candidates: [
          {
            content: {
              parts: [
                { text: "解释" },
                {
                  thought: true,
                  inlineData: { mimeType: "image/png", data: "CCCC" },
                },
                { inline_data: { mime_type: "image/webp", data: "DDDD" } },
              ],
            },
          },
        ],
      });
    },
  );
  assert.equal(await generateWithGemini(params), "data:image/webp;base64,DDDD");
  assert.equal(fetch.mock.callCount(), 1);
});

test("Gemini preserves explicit aspect ratio and gives a clear error for a response without an image", async (t) => {
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (_url: URL, init: RequestInit) => {
      assert.deepEqual(
        JSON.parse(String(init.body)).generationConfig.imageConfig,
        { aspectRatio: "16:9", imageSize: "2K" },
      );
      return Response.json({
        candidates: [{ content: { parts: [{ text: "Text only" }] } }],
      });
    },
  );
  await assert.rejects(
    generateWithGemini({ ...params, ratio: "16:9" }),
    /未返回生成的图片/,
  );
  await assert.rejects(
    generateWithGemini({
      ...params,
      maskImageUrl: "data:image/png;base64,AAAA",
    }),
    /不支持蒙版/,
  );
  assert.equal(fetch.mock.callCount(), 1);
});

test("Gemini replaces an existing API suffix without duplicating the model path", () => {
  assert.equal(
    String(
      buildGeminiImageUrl(
        "https://relay.example/v1beta/models/old:generateContent",
        "gemini-3-pro-image-preview",
      ),
    ),
    "https://relay.example/v1beta/models/gemini-3-pro-image-preview:generateContent",
  );
});
