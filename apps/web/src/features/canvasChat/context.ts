import type { ChatTurn } from "@ai-canvas-cloud/contracts";
import type { ChatConversation, ChatExchange, ChatModelOption } from "./types";

export function exchangeUserTurn(
  exchange: Pick<ChatExchange, "text" | "references">,
): ChatTurn {
  return {
    role: "user",
    text: [
      exchange.text,
      ...exchange.references
        .filter(
          (reference) =>
            !reference.excludedFromContext && reference.kind === "text",
        )
        .map(
          (reference) =>
            `引用文本「${reference.label}」：\n${reference.text ?? ""}`,
        ),
    ]
      .filter(Boolean)
      .join("\n\n"),
    imageAssetIds: exchange.references.flatMap((reference) =>
      !reference.excludedFromContext &&
      reference.kind === "image" &&
      reference.assetId
        ? [reference.assetId]
        : [],
    ),
  };
}
export function buildConversationContext(
  conversation: ChatConversation,
  exchangeIndex: number,
  model: ChatModelOption,
) {
  const current = exchangeUserTurn(conversation.exchanges[exchangeIndex]);
  if (
    current.text.length > model.contextCharacters ||
    (current.imageAssetIds?.length ?? 0) > 8
  )
    throw new Error("本条消息内容过多，请减少文字或引用素材。");
  if (current.imageAssetIds?.length && !model.supportsVision)
    throw new Error("当前模型不支持图片理解，请切换模型或移除图片。");
  const messages: ChatTurn[] = [current];
  let characters = current.text.length;
  let images = current.imageAssetIds?.length ?? 0;
  let omitted = 0;
  for (let index = exchangeIndex - 1; index >= 0; index--) {
    const exchange = conversation.exchanges[index];
    const answer = exchange.answers[exchange.activeAnswer];
    if (
      !answer ||
      !["complete", "stopped"].includes(answer.status) ||
      !answer.text.trim()
    ) {
      omitted++;
      continue;
    }
    const user = exchangeUserTurn(exchange);
    const count = user.imageAssetIds?.length ?? 0;
    if (
      messages.length + 2 > 63 ||
      characters + user.text.length + answer.text.length >
        model.contextCharacters ||
      images + count > 8 ||
      (count && !model.supportsVision)
    ) {
      omitted += index + 1;
      break;
    }
    messages.unshift(user, { role: "assistant", text: answer.text });
    characters += user.text.length + answer.text.length;
    images += count;
  }
  return { messages, omitted };
}
