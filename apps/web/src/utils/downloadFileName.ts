const IMAGE_EXTENSION_PATTERN =
  /\.(?:png|jpe?g|webp|gif|avif|bmp|svg|tiff?|ico|heic|heif)$/i;
const INVALID_FILE_NAME_CHARACTERS = /[<>:"/\\|?*\p{Cc}]+/gu;
const WINDOWS_RESERVED_NAME =
  /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;

function imageDownloadStem(name: string | undefined) {
  const stem = name
    ?.trim()
    .replace(/[. ]+$/, "")
    .replace(IMAGE_EXTENSION_PATTERN, "")
    .replace(INVALID_FILE_NAME_CHARACTERS, "_")
    .replace(/^[. ]+|[. ]+$/g, "");
  if (!stem) return "";
  // Leave room for the extension on file systems with a 255-byte limit.
  const encoder = new TextEncoder();
  let byteCount = 0;
  let prefix = "";
  for (const character of stem) {
    byteCount += encoder.encode(character).length;
    if (byteCount > 240) break;
    prefix += character;
  }
  const shortened = prefix.replace(/[. ]+$/, "");
  return WINDOWS_RESERVED_NAME.test(shortened) ? `_${shortened}` : shortened;
}

function padTimePart(value: number) {
  return String(value).padStart(2, "0");
}

/**
 * 有自定义图片名称时使用该名称；其余下载沿用 `ai_canvas{后缀}-{日期}-{时间}.{扩展名}`。
 */
export function buildDownloadFileName({
  suffix = "",
  preferredImageName,
  extension,
  timestamp = Date.now(),
}: {
  suffix?: string;
  preferredImageName?: string;
  extension: string;
  timestamp?: number;
}) {
  const cleanExtension = extension.replace(/^\./, "").toLowerCase();
  const stem = imageDownloadStem(preferredImageName);
  if (stem) return `${stem}${suffix}.${cleanExtension}`;

  const date = new Date(timestamp);
  const timePart = `${date.getFullYear()}${padTimePart(date.getMonth() + 1)}${padTimePart(date.getDate())}-${padTimePart(date.getHours())}${padTimePart(date.getMinutes())}${padTimePart(date.getSeconds())}`;
  return `ai_canvas${suffix}-${timePart}.${cleanExtension}`;
}
