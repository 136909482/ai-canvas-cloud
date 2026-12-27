import type { AssetLibraryItem } from "@ai-canvas-cloud/contracts";
import type { WorkspaceImageAsset } from "../../types/index.ts";

export const LIBRARY_DRAG_TYPE = "application/x-ai-canvas-library-item";
export const LIBRARY_SELECTION_LIMIT = 100;

export function appendLibraryPage(
  current: AssetLibraryItem[],
  page: AssetLibraryItem[],
) {
  const seen = new Set(current.map((item) => item.id));
  return [
    ...current,
    ...page.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    }),
  ];
}

export function libraryItemToImageAsset(
  item: AssetLibraryItem,
): WorkspaceImageAsset {
  return {
    assetId: item.assetId,
    projectId: null,
    assetKind: item.source,
    relativePath: `cloud-assets/${item.assetId}`,
    mimeType: item.mimeType,
    fileName: item.name,
    ...(item.thumbnailAssetId
      ? { thumbnailRelativePath: `cloud-assets/${item.thumbnailAssetId}` }
      : {}),
    originalWidth: item.width ?? undefined,
    originalHeight: item.height ?? undefined,
  };
}

export function validateLibraryUpload(file: Pick<File, "type" | "size">) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new Error("请选择 JPG、PNG 或 WebP 图片");
  if (file.size < 1 || file.size > 50 * 1024 * 1024)
    throw new Error("单张图片大小须在 1 B 至 50 MB 之间");
}
