import type { ImageApiProtocol } from "@/types";

export function normalizeImageApiProtocol(
  value: unknown,
): ImageApiProtocol | undefined {
  return value === "gemini-generate-content" ||
    value === "openai-chat-completions" ||
    value === "openai-images"
    ? value
    : undefined;
}

export { resolveImageApiProtocol } from "@ai-canvas-cloud/contracts";
