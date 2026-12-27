import { downloadMediaAsBlob } from "@/api/image/shared";
import { platformBridge } from "@/platform";
import type { WorkspaceImageAsset } from "@/types";
import { buildDownloadFileName } from "./downloadFileName";
import { downloadPreviewImage } from "./downloadPreviewImage";

const IMAGE_MIME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
  "image/tiff": "tiff",
  "image/vnd.microsoft.icon": "ico",
  "image/x-icon": "ico",
  "image/heic": "heic",
  "image/heif": "heif",
};

function getImageExtension(mimeType?: string) {
  const mediaType = mimeType?.split(";", 1)[0]?.trim().toLowerCase();
  return mediaType && Object.hasOwn(IMAGE_MIME_EXTENSIONS, mediaType)
    ? IMAGE_MIME_EXTENSIONS[mediaType]
    : undefined;
}

function inferExtension(url: string) {
  if (url.startsWith("data:")) {
    return getImageExtension(/^data:([^;,]+)/.exec(url)?.[1]);
  }
  const suffix = /\.([a-z0-9]+)$/i
    .exec(url.split(/[?#]/, 1)[0] ?? "")?.[1]
    ?.toLowerCase();
  if (suffix === "jpeg") return "jpg";
  return Object.values(IMAGE_MIME_EXTENSIONS).find((value) => value === suffix);
}

export async function downloadCanvasImage({
  imageUrl,
  imageAsset,
  preferredName,
}: {
  imageUrl: string;
  imageAsset?: WorkspaceImageAsset | null;
  preferredName?: string;
}) {
  const blob = await downloadPreviewImage({
    imageUrl,
    relativePath: imageAsset?.relativePath,
    resolveAssetUrl: (relativePath) =>
      platformBridge.resolveWorkspaceAssetUrl(relativePath),
    clearAssetUrlCache: () => platformBridge.clearWorkspaceAssetUrlCache(),
    download: (url) => downloadMediaAsBlob(url, "图片下载失败"),
  });
  const fileName = buildDownloadFileName({
    preferredImageName: preferredName,
    extension:
      getImageExtension(blob.type) ??
      getImageExtension(imageAsset?.mimeType) ??
      inferExtension(imageAsset?.fileName ?? "") ??
      inferExtension(imageUrl) ??
      "png",
  });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  try {
    anchor.href = objectUrl;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  }
}
