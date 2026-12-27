/// <reference lib="dom" />
export type ChatProtocolMessage = {
  role: "system" | "user" | "assistant";
  content:
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      >;
};

/** Shared protocol reader; an interrupted stream is never reported as a completed answer. */
export async function readChatResponse(
  response: Response,
  onDelta: (text: string) => void | Promise<void>,
  signal?: AbortSignal,
) {
  if (!response.ok) throw new Error(`模型服务返回 HTTP ${response.status}`);
  let fullText = "";
  const emit = async (content: unknown) => {
    if (typeof content !== "string" || !content) return;
    fullText += content;
    if (fullText.length > 256_000) throw new Error("回答超过长度限制");
    await onDelta(content);
  };
  if (
    (response.headers.get("content-type") ?? "").includes("application/json")
  ) {
    const payload = await response.json();
    if (payload.error) throw new Error("模型服务返回错误");
    await emit(payload.choices?.[0]?.message?.content);
  } else {
    if (!response.body) throw new Error("模型未返回可读取的内容");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let done = false;
    try {
      while (!done) {
        signal?.throwIfAborted();
        const next = await reader.read();
        buffer += decoder.decode(next.value, { stream: !next.done });
        if (buffer.length > 1_000_000) throw new Error("模型流式响应格式异常");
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
          if (data.trim() === "[DONE]") {
            done = true;
            break;
          }
          const payload = JSON.parse(data);
          if (payload.error) throw new Error("模型服务返回错误");
          const choice = payload.choices?.[0];
          await emit(choice?.delta?.content);
          if (choice?.finish_reason != null) {
            if (choice.finish_reason === "content_filter")
              throw new Error("模型未能完成回答");
            done = true;
          }
        }
        if (next.done) {
          if (!done) throw new Error("连接中断，回答未完成");
          break;
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
  signal?.throwIfAborted();
  if (!fullText.trim()) throw new Error("模型未返回可用内容");
  return fullText;
}
