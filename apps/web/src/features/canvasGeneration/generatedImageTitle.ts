// Extract a short subject locally. The storage key and upload filename stay opaque.
export function summarizeImagePrompt(prompt: unknown): string {
  if (typeof prompt !== "string") return "";
  const clean = prompt
    .slice(0, 4096)
    .replace(/(?:https?:\/\/|data:image\/|blob:)[^\s，。；]+/giu, " ")
    .replace(/--[a-z][\w-]*\b[^\n]*/gi, " ")
    .replace(/(?:反向提示词|负面提示词|negative prompt)\s*[:：][\s\S]*/i, "")
    .replace(
      /(?:@(?:参考)?(?:图(?:片)?|image)\s*\d+|\[\[(?:image|ref):[^\]]+\]\])/gi,
      " ",
    )
    .replace(
      /\b(?:\d{1,2}\s*[:：]\s*\d{1,2}|\d+[kK]|\d{3,5}\s*[x×]\s*\d{3,5})\b/g,
      " ",
    );
  const clauses = clean.split(/[，,。！？!?;；\n\r|]+/);
  const subjectLine = clauses.find((line) =>
    /^\s*(?:画面主体|主体|主题|subject)\s*[:：]/i.test(line),
  );
  if (subjectLine) clauses.unshift(subjectLine);
  for (const clause of clauses) {
    const subject = clause
      .trim()
      .replace(/^(?:#{1,6}\s*|[-*]\s+|\d+[.、]\s*)/, "")
      .replace(
        /^(?:正向提示词|提示词|画面主体|主体|主题|prompt|subject)\s*[:：]\s*/i,
        "",
      )
      .replace(
        /^(?:请(?:你)?\s*)?(?:帮我|为我|给我)?\s*(?:生成|绘制|画出|画(?=一)|创作|制作|输出|设计(?!师))(?:出)?\s*(?:一[张幅副])?\s*/,
        "",
      )
      .replace(
        /^(?:please\s+)?(?:generate|create|draw|render|paint)\s+(?:(?:an?\s+)?(?:image|photo|picture|illustration)\s+of\s+)?/i,
        "",
      )
      .replace(/[<>:"/\\|?*\p{Cc}“”‘’`#]+/gu, " ")
      .replace(/\s+/g, " ")
      .replace(/^[.\s、-]+|[.\s、-]+$/g, "");
    if (
      !subject ||
      /^(?:高清|超高清|超清|高质量|高细节|最佳质量|电影级|写实风格|masterpiece|best quality|high quality|ultra hd|uhd|(?:参考|根据|使用|基于)(?:图片?|参考图)\s*\d*)$/i.test(
        subject,
      )
    )
      continue;
    if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(subject)) continue;
    const characters = Array.from(subject);
    const limit =
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(subject)
        ? 18
        : 36;
    const prefix = characters.slice(0, limit).join("");
    if (characters.length > limit && prefix.lastIndexOf(" ") > limit / 2)
      return prefix.slice(0, prefix.lastIndexOf(" "));
    return prefix.trim();
  }
  return "";
}

export function generatedImageName(data: Record<string, unknown>) {
  const custom =
    typeof data.customImageName === "string" && data.customImageName.trim();
  if (custom) return custom;
  if (data.model === "manual-edit" || data.model === "manual-mask") return "";
  const title =
    typeof data.generatedImageTitle === "string"
      ? data.generatedImageTitle
      : summarizeImagePrompt(data.prompt);
  if (title) return title;
  const fileName = (data.imageAsset as { fileName?: string } | null)?.fileName;
  return fileName && /^(?:official|generated)-/i.test(fileName)
    ? "生成图片"
    : "";
}
