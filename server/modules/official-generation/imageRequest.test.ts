import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveImageApiProtocol,
  resolveOfficialImageParameterTemplate,
} from "@ai-canvas-cloud/contracts";
import {
  buildOfficialImageProviderRequest,
  fitsInputBudget,
  INPUT_BYTE_LIMIT,
  supportsImageOptions,
  officialImageEndpoint,
  type OfficialImageRequestSnapshot,
} from "./imageRequest.js";

const base: OfficialImageRequestSnapshot = {
  projectId: "project",
  clientTaskId: "task",
  idempotencyKey: "test-task",
  modelId: "public-id",
  resolution: "2K",
  ratio: "16:9",
  operationType: "generate",
  prompt: "风景",
  quality: "high",
  background: "transparent",
};
const images = new Map([
  [
    "reference",
    { bytes: Buffer.from("reference image"), mimeType: "image/png" },
  ],
  [
    "original",
    { bytes: Buffer.from("original image"), mimeType: "image/jpeg" },
  ],
  ["mask", { bytes: Buffer.from("mask image"), mimeType: "image/png" }],
]);

test("negative prompts are sent exactly once for each image protocol and template", () => {
  for (const [imageApiProtocol, parameterTemplate] of [
    ["gemini-generate-content", "generic"],
    ["openai-chat-completions", "generic"],
    ["openai-images", "gpt-image"],
    ["openai-images", "nano-banana"],
    ["openai-images", "generic"],
  ] as const) {
    const separate =
      imageApiProtocol === "openai-images" && parameterTemplate === "generic";
    for (const negativePrompt of ["  水印、文字  ", "   ", null]) {
      const request = {
        ...base,
        imageApiProtocol,
        parameterTemplate,
        negativePrompt,
      };
      const expected =
        negativePrompt?.trim() && !separate
          ? "风景\n\nAvoid the following in the image: 水印、文字"
          : base.prompt;
      const field =
        separate && negativePrompt?.trim() ? "水印、文字" : undefined;
      const result = buildOfficialImageProviderRequest({
        request,
        modelId: "alias",
        inputs: new Map(),
      });
      const body = JSON.parse(String(result.body));
      const prompt =
        body.contents?.[0].parts[0].text ??
        body.messages?.[0].content[0].text ??
        body.prompt;
      assert.equal(prompt, expected);
      assert.equal(body.negative_prompt, field);
      if (
        imageApiProtocol !== "openai-images" ||
        parameterTemplate === "nano-banana"
      )
        continue;
      const edit = buildOfficialImageProviderRequest({
        request: {
          ...request,
          operationType: "edit",
          editAssetId: "original",
          maskAssetId: "mask",
        },
        modelId: "alias",
        inputs: images,
      });
      assert.ok(edit.body instanceof FormData);
      assert.equal(edit.body.get("prompt"), expected);
      assert.equal(edit.body.get("negative_prompt"), field ?? null);
    }
  }
});

test("a repeated source consumes the byte budget for each embedded copy", () => {
  const rows = [{ id: "a", byte_size: INPUT_BYTE_LIMIT }];
  assert.equal(fitsInputBudget({ ...base, inputAssetIds: ["a"] }, rows), true);
  assert.equal(
    fitsInputBudget({ ...base, inputAssetIds: ["a"], editAssetId: "a" }, rows),
    false,
  );
  assert.equal(fitsInputBudget({ ...base, inputAssetIds: ["b"] }, rows), false);
});

test("2.5 Flash without image size controls cannot take higher priced resolutions", () => {
  for (const imageApiProtocol of [
    "gemini-generate-content",
    "openai-chat-completions",
  ] as const) {
    const channel = {
      priority: 1,
      providerRevisionId: "a",
      upstreamModelId: "gemini-2.5-flash-image",
      imageApiProtocol,
      parameterTemplate: "nano-banana" as const,
    };
    const req = {
      ...base,
      quality: "auto" as const,
      background: "auto" as const,
    };
    assert.equal(
      supportsImageOptions(channel, { ...req, resolution: "1K" }),
      true,
    );
    assert.equal(supportsImageOptions(channel, req), false);
    assert.equal(
      supportsImageOptions(channel, { ...req, resolution: "4K" }),
      false,
    );
  }
});

test("official templates auto-detect upstream identifiers and allow explicit overrides", () => {
  for (const id of [
    "gpt-image-1",
    "openai/gpt-image-2",
    "gpt_image_1.5",
    "gptimage2",
    "GPT-Image2",
    "relay/gptimage2-all",
  ])
    assert.equal(
      resolveOfficialImageParameterTemplate("auto", id),
      "gpt-image",
    );
  for (const id of [
    "nano-banana",
    "nano-banana-2",
    "nano-banana-pro",
    "gemini-3-pro-image-preview",
    "gemini-2.5-flash-image",
  ])
    assert.equal(
      resolveOfficialImageParameterTemplate("auto", id),
      "nano-banana",
    );
  assert.equal(
    resolveOfficialImageParameterTemplate("auto", "other-image"),
    "generic",
  );
  assert.equal(
    resolveOfficialImageParameterTemplate("gpt-image", "private-alias"),
    "gpt-image",
  );
  assert.equal(
    resolveOfficialImageParameterTemplate("generic", "gpt-image-2"),
    "generic",
  );
});

test("official 21:9 requests use the same wide presets as canvas image generation", () => {
  for (const [resolution, size] of [
    ["1K", "2016x864"],
    ["2K", "2688x1152"],
    ["4K", "3840x1648"],
  ] as const) {
    const request = buildOfficialImageProviderRequest({
      request: { ...base, resolution, ratio: "21:9" },
      modelId: "gpt-image-2",
      inputs: new Map(),
    });
    assert.equal(JSON.parse(String(request.body)).size, size);
  }
});

test("GPT generation sends selected quality and PNG background independently of the public model name", () => {
  for (const quality of ["auto", "low", "medium", "high"] as const) {
    for (const background of ["auto", "opaque", "transparent"] as const) {
      const result = buildOfficialImageProviderRequest({
        request: {
          ...base,
          parameterTemplate: "gpt-image",
          quality,
          background,
        },
        modelId: "private-alias",
        inputs: new Map(),
      });
      const payload = JSON.parse(result.body as string);
      assert.equal(result.operation, "generate");
      assert.equal(payload.quality, quality);
      assert.equal(
        payload.background,
        background === "auto" ? undefined : background,
      );
      assert.equal(payload.output_format, "png");
      assert.equal(payload.image_size, undefined);
    }
  }
});

test("GPT edit forwards quality and background alongside ordered reference files and mask", async () => {
  const result = buildOfficialImageProviderRequest({
    request: {
      ...base,
      parameterTemplate: "gpt-image",
      operationType: "edit",
      inputAssetIds: ["reference"],
      editAssetId: "original",
      maskAssetId: "mask",
    },
    modelId: "alias",
    inputs: images,
  });
  assert.equal(result.operation, "edit");
  assert.ok(result.body instanceof FormData);
  assert.equal(result.body.get("quality"), "high");
  assert.equal(result.body.get("background"), "transparent");
  const files = result.body.getAll("image") as File[];
  assert.equal(await files[0].text(), "reference image");
  assert.equal(await files[1].text(), "original image");
  assert.equal(await (result.body.get("mask") as File).text(), "mask image");
});

test("official image routing uses upstream IDs, explicit overrides and relay path prefixes", () => {
  assert.equal(
    resolveOfficialImageParameterTemplate(
      "gpt-image",
      "relay-alias",
      "openai-chat-completions",
    ),
    "generic",
  );
  assert.equal(
    resolveOfficialImageParameterTemplate(
      "gpt-image",
      "gemini-3-pro-image",
      "auto",
    ),
    "nano-banana",
  );
  for (const id of [
    "models/gemini-3-pro-image-preview",
    "Nano_Banana-2",
    "nanobanana",
  ]) {
    assert.equal(
      resolveImageApiProtocol(id, "auto"),
      "gemini-generate-content",
    );
    assert.equal(resolveImageApiProtocol(id, "openai-images"), "openai-images");
    assert.equal(
      resolveImageApiProtocol(id, "openai-chat-completions"),
      "openai-chat-completions",
    );
  }
  assert.equal(resolveImageApiProtocol("gpt-image-2"), "openai-images");
  assert.equal(
    resolveImageApiProtocol("alias", "gemini-generate-content"),
    "gemini-generate-content",
  );
  for (const path of [
    "",
    "/v1/",
    "/v1/models",
    "/v1beta",
    "/v1beta/models/old:generateContent",
    "/v1/images/generations",
    "/v1/chat/completions",
  ]) {
    const prefix = "https://relay.example/gateway";
    const url = prefix + path;
    assert.equal(
      officialImageEndpoint(url, "generateContent", "models/name/alias").href,
      prefix + "/v1beta/models/name%2Falias:generateContent",
    );
    assert.equal(
      officialImageEndpoint(url, "chat", "alias").href,
      prefix + "/v1/chat/completions",
    );
    assert.equal(
      officialImageEndpoint(url, "generate", "alias").href,
      prefix + "/v1/images/generations",
    );
    assert.equal(
      officialImageEndpoint(url, "edit", "alias").href,
      prefix + "/v1/images/edits",
    );
  }
});

test("native and chat image edits put the original first, skip Auto framing and reject masks", () => {
  for (const imageApiProtocol of [
    "gemini-generate-content",
    "openai-chat-completions",
  ] as const) {
    const request = {
      ...base,
      imageApiProtocol,
      operationType: "edit" as const,
      editAssetId: "original",
      inputAssetIds: ["reference"],
      ratio: "Auto",
    };
    const result = buildOfficialImageProviderRequest({
      request,
      modelId: "relay-alias",
      inputs: images,
    });
    const payload = JSON.parse(String(result.body));
    const inline = ["original", "reference"].map((id) => ({
      mimeType: images.get(id)!.mimeType,
      data: images.get(id)!.bytes.toString("base64"),
    }));
    if (imageApiProtocol === "gemini-generate-content") {
      assert.equal(result.operation, "generateContent");
      assert.deepEqual(payload.contents[0].parts, [
        { text: base.prompt },
        ...inline.map((inlineData) => ({ inlineData })),
      ]);
      assert.deepEqual(payload.generationConfig.imageConfig, {
        imageSize: "2K",
      });
    } else {
      assert.equal(result.operation, "chat");
      assert.equal(payload.model, "relay-alias");
      assert.equal(payload.stream, false);
      assert.deepEqual(payload.messages[0].content, [
        { type: "text", text: base.prompt },
        ...inline.map(({ mimeType, data }) => ({
          type: "image_url",
          image_url: { url: `data:${mimeType};base64,${data}` },
        })),
      ]);
      assert.deepEqual(payload.image_config, { image_size: "2K" });
    }
    for (const key of ["quality", "background", "n", "size", "response_format"])
      assert.equal(key in payload, false);
    assert.throws(
      () =>
        buildOfficialImageProviderRequest({
          request: { ...request, maskAssetId: "mask" },
          modelId: "relay-alias",
          inputs: images,
        }),
      /不支持蒙版/,
    );
    const flash = buildOfficialImageProviderRequest({
      request: { ...base, imageApiProtocol },
      modelId: "gemini-2.5-flash-image",
      inputs: new Map(),
    });
    const flashBody = JSON.parse(String(flash.body));
    if (flash.operation === "generateContent")
      assert.deepEqual(flashBody.generationConfig.imageConfig, {
        aspectRatio: "16:9",
      });
    else assert.deepEqual(flashBody.image_config, { aspect_ratio: "16:9" });
  }
});

test("pre-migration Gemini snapshots still use the original Images request", () => {
  const build = (request: OfficialImageRequestSnapshot) =>
    buildOfficialImageProviderRequest({
      request,
      modelId: "gemini-3-pro-image-preview",
      inputs: new Map(),
    });
  assert.equal(build(base).operation, "generate");
  assert.deepEqual(
    build(base),
    build({ ...base, imageApiProtocol: "openai-images" }),
  );
});

test("Nano Banana uses its own JSON image parameters and keeps private assets inline and ordered", () => {
  const result = buildOfficialImageProviderRequest({
    request: {
      ...base,
      parameterTemplate: "nano-banana",
      operationType: "edit",
      inputAssetIds: ["reference"],
      editAssetId: "original",
    },
    modelId: "alias",
    inputs: images,
  });
  assert.equal(result.operation, "generate");
  const payload = JSON.parse(result.body as string);
  assert.equal(payload.image_size, "2K");
  assert.equal(payload.aspect_ratio, "16:9");
  assert.deepEqual(payload.image_urls, [
    "data:image/png;base64," +
      images.get("reference")!.bytes.toString("base64"),
    "data:image/jpeg;base64," +
      images.get("original")!.bytes.toString("base64"),
  ]);
  for (const key of ["quality", "background", "size", "n"])
    assert.equal(key in payload, false);
  assert.throws(
    () =>
      buildOfficialImageProviderRequest({
        request: {
          ...base,
          parameterTemplate: "nano-banana",
          maskAssetId: "mask",
        },
        modelId: "alias",
        inputs: images,
      }),
    /不支持蒙版/,
  );
});

test("generic override discards stale GPT settings and legacy snapshots still resolve", () => {
  const result = buildOfficialImageProviderRequest({
    request: { ...base, parameterTemplate: "generic" },
    modelId: "gpt-image-2",
    inputs: new Map(),
  });
  const payload = JSON.parse(result.body as string);
  assert.equal(payload.quality, undefined);
  assert.equal(payload.background, undefined);
  assert.equal(payload.size, "2048x1152");
  const legacy = buildOfficialImageProviderRequest({
    request: { ...base, quality: undefined, background: undefined },
    modelId: "gpt-image-1",
    inputs: new Map(),
  });
  assert.equal(JSON.parse(legacy.body as string).quality, "auto");
});

function pngHeader(width: number, height: number) {
  // Give the dimension reader a PNG signature and IHDR chunk.
  const bytes = Buffer.from(
    "89504e470d0a1a0a0000000d4948445200000000000000000806000000",
    "hex",
  );
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return { bytes, mimeType: "image/png" };
}

const ratioInputs = new Map([
  ["style", pngHeader(900, 1600)],
  ["layout", pngHeader(2800, 2000)],
  ["original", pngHeader(1200, 1600)],
  ["mask", pngHeader(1000, 1000)],
]);

function editSize(
  overrides: Partial<OfficialImageRequestSnapshot>,
  inputs = ratioInputs,
) {
  const { body } = buildOfficialImageProviderRequest({
    request: {
      ...base,
      ratio: "Auto",
      inputAssetIds: ["layout", "style"],
      ...overrides,
    },
    modelId: "gpt-image-2",
    inputs,
  });
  assert.ok(body instanceof FormData);
  return body.get("size");
}

test("official GPT Image Auto follows the first reference in request order and keeps 2K", () => {
  assert.equal(editSize({}), "2048x1536");
  assert.equal(editSize({ inputAssetIds: ["style", "layout"] }), "1152x2048");
  assert.equal(editSize({ ratio: "16:9" }), "2048x1152");
});

test("official GPT Image Auto follows the edit original rather than a style image or mask", () => {
  assert.equal(
    editSize({
      operationType: "edit",
      editAssetId: "original",
      maskAssetId: "mask",
    }),
    "1536x2048",
  );
});

test("unreadable primary dimensions keep the existing resolution fallback", () => {
  const inputs = new Map(ratioInputs);
  inputs.set("layout", {
    bytes: Buffer.from("invalid"),
    mimeType: "image/png",
  });
  assert.equal(editSize({}, inputs), "2048x2048");
});
