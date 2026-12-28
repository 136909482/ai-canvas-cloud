import { platformBridge } from "@/platform";
import type { AssetPurpose } from "@ai-canvas-cloud/contracts";
import {
  buildWorkspaceThumbnailPath,
  getWorkspaceAssetPathParts,
} from "@/features/projectManager/projectAssetPaths";
import type { WorkspaceImageAsset } from "@/types";
import { readMediaUrlAsBlob } from "@/utils/mediaDataUrl";

export const WORKSPACE_IMAGE_THUMBNAIL_MAX_EDGE = 768;

type ImageDimensions = {
  width: number;
  height: number;
};

type WorkspaceImageAssetInput = {
  assertActive?: () => void;
  signal?: AbortSignal;
  deferLibraryEnrollment?: boolean;
  idempotencyKey?: string;
  pathSegments: string[];
  fileName: string;
  blob: Blob;
  originalWidth?: number;
  originalHeight?: number;
  purpose?: AssetPurpose;
  thumbnailParentAssetId?: string;
  libraryFolderId?: string | null;
};

type WorkspaceImageThumbnailInput = WorkspaceImageAssetInput;

type RestoreWorkspaceImageThumbnailInput = {
  asset: Pick<
    WorkspaceImageAsset,
    | "relativePath"
    | "fileName"
    | "thumbnailRelativePath"
    | "originalWidth"
    | "originalHeight"
    | "projectId"
  >;
  imageUrl: string;
};

type ThumbnailResult = {
  blob: Blob;
  width: number;
  height: number;
};

function getSafeDimension(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : 0;
}

function loadImageElementFromBlob(blob: Blob) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const image = new Image();

    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Failed to read image asset dimensions"));
    };

    image.src = objectUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/webp", 0.72);
  });
}

function buildThumbnailFileName(fileName: string) {
  const dotIndex = fileName.lastIndexOf(".");
  const baseName = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
  return `${baseName || "image"}-thumbnail.webp`;
}

async function readBlobImageDimensions(blob: Blob): Promise<ImageDimensions> {
  const image = await loadImageElementFromBlob(blob);
  return {
    width: getSafeDimension(image.naturalWidth || image.width),
    height: getSafeDimension(image.naturalHeight || image.height),
  };
}

async function createThumbnail(
  blob: Blob,
  original: ImageDimensions,
): Promise<ThumbnailResult | null> {
  if (original.width <= 0 || original.height <= 0) {
    return null;
  }

  const scale = Math.min(
    1,
    WORKSPACE_IMAGE_THUMBNAIL_MAX_EDGE /
      Math.max(original.width, original.height),
  );
  if (scale >= 1) {
    return null;
  }

  const image = await loadImageElementFromBlob(blob);
  const width = Math.max(1, Math.round(original.width * scale));
  const height = Math.max(1, Math.round(original.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d", { alpha: true });
  if (!context) {
    return null;
  }

  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "medium";
  context.drawImage(image, 0, 0, width, height);

  const thumbnailBlob = await canvasToBlob(canvas);
  if (!thumbnailBlob) {
    return null;
  }

  return {
    blob: thumbnailBlob,
    width,
    height,
  };
}

export async function writeWorkspaceImageAsset(
  input: WorkspaceImageAssetInput,
): Promise<WorkspaceImageAsset> {
  input.signal?.throwIfAborted();
  const originalWidth = getSafeDimension(input.originalWidth);
  const originalHeight = getSafeDimension(input.originalHeight);
  const original =
    originalWidth > 0 && originalHeight > 0
      ? { width: originalWidth, height: originalHeight }
      : await readBlobImageDimensions(input.blob);

  input.assertActive?.();
  const asset = await platformBridge.writeWorkspaceAsset({
    signal: input.signal,
    deferLibraryEnrollment: input.deferLibraryEnrollment,
    idempotencyKey: input.idempotencyKey,
    pathSegments: input.pathSegments,
    fileName: input.fileName,
    blob: input.blob,
    width: original.width || undefined,
    height: original.height || undefined,
    purpose: input.purpose ?? "image",
    ...(input.libraryFolderId
      ? { libraryFolderId: input.libraryFolderId }
      : {}),
    ...(input.purpose === "mask" ? { referenceRole: "mask" as const } : {}),
  });

  const enrichedAsset: WorkspaceImageAsset = {
    ...asset,
    originalWidth: original.width || undefined,
    originalHeight: original.height || undefined,
    displayWidth: original.width || undefined,
    displayHeight: original.height || undefined,
  };

  try {
    input.signal?.throwIfAborted();
    input.assertActive?.();
    const thumbnailMeta = await writeWorkspaceImageThumbnailAsset({
      ...input,
      thumbnailParentAssetId: asset.assetId,
      originalWidth: original.width,
      originalHeight: original.height,
    });

    return {
      ...enrichedAsset,
      ...thumbnailMeta,
    };
  } catch {
    input.signal?.throwIfAborted();
    return enrichedAsset;
  }
}

export async function writeWorkspaceImageThumbnailAsset(
  input: WorkspaceImageThumbnailInput,
): Promise<Partial<WorkspaceImageAsset>> {
  input.signal?.throwIfAborted();
  const originalWidth = getSafeDimension(input.originalWidth);
  const originalHeight = getSafeDimension(input.originalHeight);
  const original =
    originalWidth > 0 && originalHeight > 0
      ? { width: originalWidth, height: originalHeight }
      : await readBlobImageDimensions(input.blob);
  const thumbnail = await createThumbnail(input.blob, original);
  input.signal?.throwIfAborted();

  if (!thumbnail) {
    return {
      originalWidth: original.width || undefined,
      originalHeight: original.height || undefined,
      displayWidth: original.width || undefined,
      displayHeight: original.height || undefined,
    };
  }

  input.assertActive?.();
  const thumbnailAsset = await platformBridge.writeWorkspaceAsset({
    signal: input.signal,
    pathSegments: buildWorkspaceThumbnailPath(input.pathSegments),
    fileName: buildThumbnailFileName(input.fileName),
    blob: thumbnail.blob,
    assetKind: "thumbnail",
    referenceRole: "thumbnail",
    purpose: "thumbnail",
    thumbnailParentAssetId: input.thumbnailParentAssetId,
    width: thumbnail.width,
    height: thumbnail.height,
  });

  return {
    thumbnailRelativePath: thumbnailAsset.relativePath,
    originalWidth: original.width || undefined,
    originalHeight: original.height || undefined,
    displayWidth: thumbnail.width,
    displayHeight: thumbnail.height,
  };
}

export async function restoreWorkspaceImageThumbnailAsset(
  input: RestoreWorkspaceImageThumbnailInput,
): Promise<Partial<WorkspaceImageAsset> | null> {
  if (!input.asset.relativePath || !input.imageUrl) {
    return null;
  }

  const blob = await readMediaUrlAsBlob(
    input.imageUrl,
    "原图读取失败，无法恢复预览图",
  );
  const originalWidth = getSafeDimension(input.asset.originalWidth);
  const originalHeight = getSafeDimension(input.asset.originalHeight);
  const original =
    originalWidth > 0 && originalHeight > 0
      ? { width: originalWidth, height: originalHeight }
      : await readBlobImageDimensions(blob);
  const thumbnail = await createThumbnail(blob, original);

  if (!thumbnail) {
    return {
      originalWidth: original.width || undefined,
      originalHeight: original.height || undefined,
      displayWidth: original.width || undefined,
      displayHeight: original.height || undefined,
    };
  }

  if (
    input.asset.thumbnailRelativePath &&
    !input.asset.relativePath.startsWith("cloud-assets/")
  ) {
    const restoredAsset = await platformBridge.writeWorkspaceAssetAtPath({
      relativePath: input.asset.thumbnailRelativePath,
      blob: thumbnail.blob,
      width: thumbnail.width,
      height: thumbnail.height,
    });

    return {
      thumbnailRelativePath: restoredAsset.relativePath,
      originalWidth: original.width || undefined,
      originalHeight: original.height || undefined,
      displayWidth: thumbnail.width,
      displayHeight: thumbnail.height,
    };
  }

  const pathParts = input.asset.projectId
    ? {
        pathSegments: ["projects", input.asset.projectId],
        fileName: input.asset.fileName,
      }
    : getWorkspaceAssetPathParts(
        input.asset.relativePath,
        input.asset.fileName,
      );
  const thumbnailAsset = await platformBridge.writeWorkspaceAsset({
    pathSegments: buildWorkspaceThumbnailPath(pathParts.pathSegments),
    fileName: buildThumbnailFileName(pathParts.fileName),
    blob: thumbnail.blob,
    projectId: input.asset.projectId,
    assetKind: "thumbnail",
    referenceRole: "thumbnail",
    purpose: "thumbnail",
    thumbnailParentAssetId: input.asset.relativePath.startsWith("cloud-assets/")
      ? input.asset.relativePath.slice("cloud-assets/".length)
      : undefined,
    width: thumbnail.width,
    height: thumbnail.height,
  });

  return {
    thumbnailRelativePath: thumbnailAsset.relativePath,
    originalWidth: original.width || undefined,
    originalHeight: original.height || undefined,
    displayWidth: thumbnail.width,
    displayHeight: thumbnail.height,
  };
}
