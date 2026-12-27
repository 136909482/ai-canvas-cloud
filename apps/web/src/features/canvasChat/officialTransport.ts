import type {
  ChatTurn,
  OfficialChatResponse,
  OfficialChatStreamEvent,
  OfficialChatModelsResponse,
} from "@ai-canvas-cloud/contracts";
import { API_V1_PREFIX } from "@ai-canvas-cloud/contracts/http";
import {
  AUTH_SESSION_EXPIRED_EVENT,
  requestCloudJson,
} from "../../api/cloudApiClient";
import type { ChatModelOption } from "./types";
export const loadOfficialChatModels = () =>
  requestCloudJson<OfficialChatModelsResponse>("/official-chat-models");
export const getOfficialChatRequest = (id: string) =>
  requestCloudJson<OfficialChatResponse>(
    `/official-chat-requests/${encodeURIComponent(id)}`,
    { signal: AbortSignal.timeout(10000) },
  );
export const cancelOfficialChat = (id: string) =>
  requestCloudJson<OfficialChatResponse>(
    `/official-chat-requests/${encodeURIComponent(id)}/cancel`,
    { method: "POST", signal: AbortSignal.timeout(10000) },
  );
export async function executeOfficialChat(input: {
  model: ChatModelOption;
  messages: ChatTurn[];
  projectId: string;
  requestId: string;
  signal: AbortSignal;
  onDelta: (text: string) => void;
  onSettlement: (response: OfficialChatResponse) => void;
}) {
  const { model, messages, signal, onDelta } = input;
  try {
    const reserved = await requestCloudJson<OfficialChatResponse>(
      "/official-chat-requests",
      {
        method: "POST",
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          id: input.requestId,
          projectId: input.projectId,
          modelId: model.value.slice("official:".length),
          expectedPrice: model.price,
        }),
      },
    );
    input.onSettlement(reserved);
    if (signal.aborted) {
      input.onSettlement(await cancelOfficialChat(input.requestId));
      signal.throwIfAborted();
    }
    const response = await fetch(
      `${API_V1_PREFIX}/official-chat-requests/${encodeURIComponent(input.requestId)}/stream`,
      {
        method: "POST",
        credentials: "include",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages }),
      },
    );
    if (response.status === 401)
      window.dispatchEvent(new CustomEvent(AUTH_SESSION_EXPIRED_EVENT));
    if (!response.ok || !response.body) throw new Error("平台对话未能开始");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let complete = false;
    let text = "";
    try {
      while (!complete) {
        signal.throwIfAborted();
        const next = await reader.read();
        buffer += decoder.decode(next.value, { stream: !next.done });
        if (buffer.length > 1_000_000) throw new Error("平台回答格式异常");
        let separator: RegExpExecArray | null;
        while ((separator = /\r?\n\r?\n/.exec(buffer))) {
          const event = buffer.slice(0, separator.index);
          buffer = buffer.slice(separator.index + separator[0].length);
          const data = event
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n");
          if (!data) continue;
          const parsed = JSON.parse(data) as OfficialChatStreamEvent;
          if (parsed.type === "delta") {
            text += parsed.text;
            onDelta(parsed.text);
          } else if (parsed.type === "done") {
            input.onSettlement(parsed.result);
            complete = true;
          } else if (parsed.type === "error") {
            if (parsed.result) input.onSettlement(parsed.result);
            throw new Error(parsed.message.replace(/^官方/, "平台"));
          }
        }
        if (next.done) break;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    if (!complete) throw new Error("连接中断，回答未完成");
    return text;
  } catch (error) {
    // Connection failures release on the server. Only explicit stops capture partial output.
    await getOfficialChatRequest(input.requestId)
      .then(async (result) => {
        if (result.request.status === "ready")
          result = await cancelOfficialChat(input.requestId);
        input.onSettlement(result);
      })
      .catch(() => undefined);
    throw error;
  }
}
