import {
  blobToDataUrl,
  buildApiError,
  convertReferenceImageToFile,
  getNetworkErrorMessage,
  normalizeReferenceImages,
  resolveImageOperationType,
} from "./shared.ts";
import type { GenerateImageParams } from "./types.ts";

import {
  buildGeminiImageBody,
  buildGeminiImageUrl,
  extractGeminiImage,
} from "@ai-canvas-cloud/contracts";
export { buildGeminiImageUrl };

function imageData(dataUrl: string) {
  const match = /^data:(image\/[\w.+-]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match?.[1] || !match[2]) throw new Error("参考图不是有效的图片数据");
  return { mimeType: match[1], data: match[2] };
}

export async function generateWithGemini(params: GenerateImageParams) {
  if (params.maskImageUrl) throw new Error("Gemini 原生生图暂不支持蒙版重绘");

  const sources = normalizeReferenceImages(
    params.referenceImageUrl,
    params.referenceImageUrls,
  );
  if (
    resolveImageOperationType(params) === "image-edit" &&
    params.editImageUrl
  ) {
    sources.unshift(params.editImageUrl);
  }
  const parts = await Promise.all(
    sources.map(async (source, index) =>
      imageData(
        source.startsWith("data:image/")
          ? source
          : await blobToDataUrl(
              await convertReferenceImageToFile(source, index),
            ),
      ),
    ),
  );
  const url = buildGeminiImageUrl(params.apiUrl, params.model);
  const headers = new Headers({ "Content-Type": "application/json" });
  if (url.hostname === "generativelanguage.googleapis.com") {
    headers.set("x-goog-api-key", params.apiKey);
  } else {
    headers.set("Authorization", `Bearer ${params.apiKey}`);
  }
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(buildGeminiImageBody(params, parts)),
    redirect: "error",
    signal: params.signal,
  }).catch((error: unknown) => {
    throw new Error(getNetworkErrorMessage(error, "Gemini 生图"), {
      cause: error,
    });
  });
  if (!response.ok) throw await buildApiError(response, "Gemini 生图");
  const image = extractGeminiImage(await response.json());
  return `data:${image.mimeType};base64,${image.data}`;
}
