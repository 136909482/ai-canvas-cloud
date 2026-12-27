export type ImageApiProtocol =
  "gemini-generate-content" | "openai-chat-completions" | "openai-images";
export type ImageApiProtocolSetting = "auto" | ImageApiProtocol;

export function isGptImageModelId(id: string) {
  return /(?:^|[-_/])gpt[-_]?image(?:\d+(?:\.\d+)?)?(?:[-_/]|$)/i.test(
    id.trim(),
  );
}

export function isGeminiImageModel(modelId: string) {
  const id = modelId.trim().toLowerCase();
  return (
    /nano[-_ ]?banana/.test(id) ||
    (id.includes("gemini") && id.includes("image"))
  );
}

export function resolveImageApiProtocol(
  modelId: string,
  override?: ImageApiProtocolSetting,
): ImageApiProtocol {
  if (override && override !== "auto") return override;
  return isGeminiImageModel(modelId)
    ? "gemini-generate-content"
    : "openai-images";
}

type ImageParams = {
  model: string;
  prompt: string;
  ratio?: string;
  resolution?: string;
};
type InlineImage = { mimeType: string; data: string };

export function imageApiBasePath(pathname: string) {
  return pathname
    .replace(/\/+$/, "")
    .replace(
      /\/(?:v1(?:beta)?\/)?(?:images\/(?:generations|edits)|chat\/completions|models(?:\/[^/]+:generateContent)?)$/,
      "",
    )
    .replace(/\/v1(?:beta)?$/, "");
}

export function buildGeminiImageUrl(baseUrl: string, model: string) {
  const url = new URL(baseUrl);
  const modelId = model.trim().replace(/^models\//, "");
  if (!modelId || modelId === "." || modelId === "..") {
    throw new Error("请填写 Gemini 模型 ID");
  }
  const prefix = imageApiBasePath(url.pathname);
  url.pathname = `${prefix}/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
  return url;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined;
}

export function extractGeminiImage(payload: unknown) {
  const candidates = record(payload)?.candidates;
  if (Array.isArray(candidates)) {
    for (const candidate of candidates) {
      const parts = record(record(candidate)?.content)?.parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        const entry = record(part);
        if (entry?.thought === true) continue;
        const data = record(entry?.inlineData ?? entry?.inline_data);
        const mime = data?.mimeType ?? data?.mime_type;
        if (
          typeof mime === "string" &&
          /^image\/(?:png|jpeg|webp)$/i.test(mime) &&
          typeof data?.data === "string" &&
          data.data.trim()
        ) {
          return { mimeType: mime, data: data.data };
        }
      }
    }
  }
  throw new Error("Gemini 未返回生成的图片");
}

export function buildGeminiImageBody(
  params: ImageParams,
  images: InlineImage[],
) {
  const parts = images.map((inlineData) => ({ inlineData }));
  const imageSize = params.resolution || "1K";
  const aspectRatio = params.ratio?.trim();
  const imageConfig = {
    ...(!isGemini25FlashImageModel(params.model) ? { imageSize } : {}),
    ...(aspectRatio && aspectRatio.toLowerCase() !== "auto"
      ? { aspectRatio }
      : {}),
  };
  return {
    contents: [{ role: "user", parts: [{ text: params.prompt }, ...parts] }],
    generationConfig: {
      responseModalities: ["TEXT", "IMAGE"],
      ...(Object.keys(imageConfig).length ? { imageConfig } : {}),
    },
  };
}

const GEMINI_25_IMAGE_RATIOS = new Set([
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9",
]);

export function isGemini25FlashImageModel(model: string) {
  return model.trim().toLowerCase().includes("gemini-2.5-flash-image");
}

export function normalizeGeminiImageResolution(resolution?: string) {
  const normalized = resolution?.trim().toLowerCase();

  switch (normalized) {
    case "0.5k":
      return "0.5K";
    case "2k":
      return "2K";
    case "4k":
      return "4K";
    case "1k":
    default:
      return "1K";
  }
}

export function buildGeminiImageConfig(params: ImageParams, size: string) {
  if (isGemini25FlashImageModel(params.model)) {
    const requestedRatio = params.ratio?.trim();
    return requestedRatio && GEMINI_25_IMAGE_RATIOS.has(requestedRatio)
      ? { aspect_ratio: requestedRatio }
      : null;
  }

  return {
    image_size: normalizeGeminiImageResolution(params.resolution),
    ...(size === "auto" ? {} : { aspect_ratio: size }),
  };
}

export function buildChatImageBody(
  params: ImageParams,
  inlineImages: string[],
  size: string,
) {
  const imageConfig = buildGeminiImageConfig(
    params,
    size.toLowerCase() === "auto" ? "auto" : size,
  );
  return {
    model: params.model,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: params.prompt },
          ...inlineImages.map((imageUrl) => ({
            type: "image_url",
            image_url: { url: imageUrl },
          })),
        ],
      },
    ],
    stream: false,
    modalities: ["text", "image"],
    ...(imageConfig ? { image_config: imageConfig } : {}),
  };
}
