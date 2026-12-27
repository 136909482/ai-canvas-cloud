import {
  buildChatImageBody,
  buildGeminiImageBody,
  buildGeminiImageUrl,
  imageApiBasePath,
  isGemini25FlashImageModel,
  resolveOfficialImageParameterTemplate,
  type CreateOfficialImageTaskRequest,
  type ImageApiProtocol,
  type OfficialImageParameterTemplate,
} from "@ai-canvas-cloud/contracts";
import { imageSize } from "image-size";

export interface ImageChannelSnapshot {
  priority: number;
  providerRevisionId: string;
  upstreamModelId: string;
  imageApiProtocol: ImageApiProtocol;
  parameterTemplate: OfficialImageParameterTemplate;
}

// Count the bytes actually embedded in a request, including multiple roles
// referring to the same source. Keep this check independent of storage quotas.
export const INPUT_BYTE_LIMIT = 12 * 1024 * 1024;

export function imageInputIds(request: CreateOfficialImageTaskRequest) {
  return [
    ...(request.inputAssetIds ?? []),
    request.editAssetId,
    request.maskAssetId,
  ]
    .filter((id): id is string => Boolean(id))
    .map((id) => id.toLowerCase());
}

export function fitsInputBudget(
  request: CreateOfficialImageTaskRequest,
  rows: { id: string; byte_size: string | number }[],
) {
  const sizes = new Map(rows.map((row) => [row.id, Number(row.byte_size)]));
  let total = 0;
  for (const id of imageInputIds(request)) {
    const size = sizes.get(id);
    if (!size || !Number.isSafeInteger(size) || size < 0) return false;
    total += size;
  }
  return total <= INPUT_BYTE_LIMIT;
}

export function supportsResolution(
  channel: ImageChannelSnapshot,
  resolution: CreateOfficialImageTaskRequest["resolution"],
) {
  return (
    resolution === "1K" ||
    channel.imageApiProtocol === "openai-images" ||
    !isGemini25FlashImageModel(channel.upstreamModelId)
  );
}

export function channelImageOptions(channel: ImageChannelSnapshot) {
  const images = channel.imageApiProtocol === "openai-images";
  return {
    qualityAndBackground: images && channel.parameterTemplate === "gpt-image",
    mask: images && channel.parameterTemplate !== "nano-banana",
  };
}

export function supportsImageOptions(
  channel: ImageChannelSnapshot,
  request: CreateOfficialImageTaskRequest,
) {
  const options = channelImageOptions(channel);
  if (!supportsResolution(channel, request.resolution)) return false;
  if (request.maskAssetId && !options.mask) return false;
  if (
    (request.quality && request.quality !== "auto") ||
    (request.background && request.background !== "auto")
  )
    return options.qualityAndBackground;
  return true;
}

export type OfficialImageRequestSnapshot = CreateOfficialImageTaskRequest & {
  channels?: ImageChannelSnapshot[];
  parameterTemplate?: OfficialImageParameterTemplate;
  imageApiProtocol?: ImageApiProtocol;
};

type ImageOperation = "generate" | "edit" | "generateContent" | "chat";

export function officialImageEndpoint(
  baseUrl: string,
  operation: ImageOperation,
  modelId: string,
) {
  if (operation === "generateContent")
    return buildGeminiImageUrl(baseUrl, modelId);
  const url = new URL(baseUrl);
  const suffix =
    operation === "chat"
      ? "chat/completions"
      : operation === "edit"
        ? "images/edits"
        : "images/generations";
  url.pathname = `${imageApiBasePath(url.pathname)}/v1/${suffix}`;
  return url;
}

type InputImage = { bytes: Buffer; mimeType: string };

const OUTPUT_SIZES: Record<
  string,
  Record<CreateOfficialImageTaskRequest["resolution"], string>
> = {
  "1:1": { "1K": "1024x1024", "2K": "2048x2048", "4K": "2880x2880" },
  "3:2": { "1K": "1536x1024", "2K": "2048x1360", "4K": "3520x2336" },
  "2:3": { "1K": "1024x1536", "2K": "1360x2048", "4K": "2336x3520" },
  "4:3": { "1K": "1024x768", "2K": "2048x1536", "4K": "3312x2480" },
  "3:4": { "1K": "768x1024", "2K": "1536x2048", "4K": "2480x3312" },
  "16:9": { "1K": "1536x864", "2K": "2048x1152", "4K": "3840x2160" },
  "21:9": { "1K": "2016x864", "2K": "2688x1152", "4K": "3840x1648" },
  "9:16": { "1K": "864x1536", "2K": "1152x2048", "4K": "2160x3840" },
};

function closestReferenceRatio(image: InputImage | undefined): string | null {
  if (!image) return null;
  try {
    const { width, height, orientation = 1 } = imageSize(image.bytes);
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    )
      return null;
    const ratio =
      orientation >= 5 && orientation <= 8 ? height / width : width / height;
    let closest = "1:1";
    let distance = Infinity;
    for (const candidate of Object.keys(OUTPUT_SIZES)) {
      const [w, h] = candidate.split(":").map(Number);
      const delta = Math.abs(Math.log(ratio / (w! / h!)));
      if (delta < distance) {
        distance = delta;
        closest = candidate;
      }
    }
    return closest;
  } catch {
    return null;
  }
}

export function buildOfficialImageProviderRequest({
  request,
  modelId,
  inputs,
}: {
  request: OfficialImageRequestSnapshot;
  modelId: string;
  inputs: ReadonlyMap<string, InputImage>;
}): {
  operation: ImageOperation;
  contentType?: string;
  body: string | FormData;
} {
  // Snapshots submitted before 0052 always used Images, including Gemini aliases.
  const protocol = request.imageApiProtocol ?? "openai-images";
  const template = resolveOfficialImageParameterTemplate(
    request.parameterTemplate,
    modelId,
  );
  const negative = request.negativePrompt?.trim();
  const separateNegative =
    protocol === "openai-images" && template === "generic";
  const prompt =
    negative && !separateNegative
      ? `${request.prompt}\n\nAvoid the following in the image: ${negative}`
      : request.prompt;
  if (protocol !== "openai-images") {
    if (request.maskAssetId) throw new Error("此生图接口不支持蒙版重绘");
    const images = [request.editAssetId, ...(request.inputAssetIds ?? [])]
      .filter((id): id is string => Boolean(id))
      .map((id) => {
        const image = inputs.get(id);
        if (!image) throw new Error("Official task input image is unavailable");
        return {
          mimeType: image.mimeType,
          data: image.bytes.toString("base64"),
        };
      });
    const params = {
      model: modelId,
      prompt,
      resolution: request.resolution,
      ratio: request.ratio,
    };
    const gemini = protocol === "gemini-generate-content";
    return {
      operation: gemini ? "generateContent" : "chat",
      contentType: "application/json",
      body: JSON.stringify(
        gemini
          ? buildGeminiImageBody(params, images)
          : buildChatImageBody(
              params,
              images.map(
                ({ mimeType, data }) => `data:${mimeType};base64,${data}`,
              ),
              request.ratio.trim() || "auto",
            ),
      ),
    };
  }

  const orderedIds = [
    ...(request.inputAssetIds ?? []),
    request.editAssetId,
  ].filter((id): id is string => Boolean(id));
  const outputSettings =
    template === "gpt-image"
      ? {
          quality: request.quality ?? "auto",
          output_format: "png",
          ...(request.background && request.background !== "auto"
            ? { background: request.background }
            : {}),
        }
      : {
          response_format: "b64_json",
          ...(separateNegative && negative
            ? { negative_prompt: negative }
            : {}),
        };

  if (template === "nano-banana") {
    if (request.maskAssetId) throw new Error("Nano Banana 模板不支持蒙版重绘");
    return {
      operation: "generate",
      contentType: "application/json",
      body: JSON.stringify({
        model: modelId,
        prompt,
        response_format: "b64_json",
        image_size: request.resolution,
        ...(request.ratio === "Auto" ? {} : { aspect_ratio: request.ratio }),
        ...(orderedIds.length
          ? {
              image_urls: orderedIds.map((id) => {
                const image = inputs.get(id);
                if (!image)
                  throw new Error("Official task input image is unavailable");
                return `data:${image.mimeType};base64,${image.bytes.toString("base64")}`;
              }),
            }
          : {}),
      }),
    };
  }

  const primaryImageId = request.editAssetId ?? request.inputAssetIds?.[0];
  const ratio =
    request.ratio === "Auto" && template === "gpt-image" && primaryImageId
      ? (closestReferenceRatio(inputs.get(primaryImageId)) ?? "Auto")
      : request.ratio;
  const size =
    (Object.hasOwn(OUTPUT_SIZES, ratio)
      ? OUTPUT_SIZES[ratio]?.[request.resolution]
      : undefined) ?? OUTPUT_SIZES["1:1"]![request.resolution];

  if (request.operationType === "generate" && inputs.size === 0) {
    return {
      operation: "generate",
      contentType: "application/json",
      body: JSON.stringify({
        model: modelId,
        prompt,
        size,
        n: 1,
        ...outputSettings,
      }),
    };
  }

  const form = new FormData();
  for (const [key, value] of Object.entries({
    model: modelId,
    prompt,
    size,
    n: 1,
    ...outputSettings,
  })) {
    form.set(key, String(value));
  }
  const appendImage = (field: string, id: string, index: number) => {
    const image = inputs.get(id);
    if (!image) throw new Error("Official task input image is unavailable");
    const ext =
      image.mimeType === "image/jpeg"
        ? "jpg"
        : image.mimeType === "image/webp"
          ? "webp"
          : "png";
    form.append(
      field,
      new Blob([image.bytes], { type: image.mimeType }),
      `input-${index}.${ext}`,
    );
  };
  orderedIds.forEach((id, index) => appendImage("image", id, index));
  if (request.maskAssetId)
    appendImage("mask", request.maskAssetId, orderedIds.length);
  return { operation: "edit", body: form };
}
