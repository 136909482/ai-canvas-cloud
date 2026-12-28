import { platformBridge } from "@/platform";
import { writeWorkspaceImageAsset } from "@/features/imageAssets/runtime";
import { buildProjectAssetPath } from "@/features/projectManager/projectAssetPaths";
import type { WorkspaceImageAsset } from "@/types";
import { useSettingsStore } from "@/store/useSettingsStore";
import { readCropGrid, type CropGrid } from "./grid";

export interface CropTileResult {
  row: number;
  column: number;
  width: number;
  height: number;
  ratio: string;
  imageUrl: string;
  imageAsset: WorkspaceImageAsset | null;
}

function greatestCommonDivisor(left: number, right: number): number {
  return right === 0 ? left : greatestCommonDivisor(right, left % right);
}

function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
        return;
      }

      reject(new Error("裁切结果转换失败"));
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error("裁切结果转换失败"));
    reader.readAsDataURL(blob);
  });
}

async function loadCropImage(imageUrl: string, assetPath?: string) {
  // The preview URL can be a thumbnail or a stale signed URL. Read the original
  // through the same cache and signed URL refresh path as the image preview.
  let objectUrl: string | undefined;
  if (assetPath) {
    try {
      const blob = await platformBridge.loadWorkspaceAssetBlob(assetPath);
      objectUrl = URL.createObjectURL(blob);
    } catch {
      throw new Error("无法读取云端原图，请检查网络或重新加载图片后再裁切。");
    }
  }

  const src = objectUrl ?? imageUrl;
  const local = src.startsWith("data:") || src.startsWith("blob:");
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      // Request CORS before assigning src so drawImage keeps the canvas exportable.
      if (!local) image.crossOrigin = "anonymous";
      image.onload = () => resolve(image);
      image.onerror = () =>
        reject(
          new Error(
            local
              ? "原图加载失败，请检查图片文件是否有效。"
              : "无法读取原图，请检查图片链接或将图片上传到画布后再裁切。",
          ),
        );
      image.src = src;
    });
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType = "image/png") {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }

      reject(new Error("裁切结果导出失败"));
    }, mimeType);
  });
}

function formatRatio(width: number, height: number) {
  if (width <= 0 || height <= 0) {
    return "1:1";
  }

  const divisor = greatestCommonDivisor(width, height);
  const ratioWidth = Math.max(1, Math.round(width / divisor));
  const ratioHeight = Math.max(1, Math.round(height / divisor));
  return `${ratioWidth}:${ratioHeight}`;
}

function buildCropOutputFileName(row: number, column: number, blob: Blob) {
  const extension =
    blob.type === "image/jpeg"
      ? "jpg"
      : blob.type === "image/webp"
        ? "webp"
        : "png";

  return `crop-r${row + 1}-c${column + 1}.${extension}`;
}

async function persistCropTile(
  blob: Blob,
  projectId: string | null,
  cropNodeId: string,
  row: number,
  column: number,
) {
  if (!useSettingsStore.getState().runtime.workspaceConfigured) {
    return {
      imageAsset: null,
      imageUrl: await blobToDataUrl(blob),
    };
  }

  const imageAsset = await writeWorkspaceImageAsset({
    pathSegments: buildProjectAssetPath(projectId, "crops", cropNodeId),
    fileName: buildCropOutputFileName(row, column, blob),
    blob,
  });

  return {
    imageAsset,
    imageUrl: await platformBridge.resolveWorkspaceAssetUrl(
      imageAsset.relativePath,
    ),
  };
}

export async function cropImageIntoTiles(
  input: CropGrid & {
    projectId: string | null;
    cropNodeId: string;
    imageUrl: string;
    imageAssetPath?: string;
  },
) {
  const image = await loadCropImage(input.imageUrl, input.imageAssetPath);
  const { rowCount, columnCount, horizontalCuts, verticalCuts } =
    readCropGrid(input);
  const horizontalBoundaries = [0, ...horizontalCuts, 1];
  const verticalBoundaries = [0, ...verticalCuts, 1];
  const results: CropTileResult[] = [];

  for (let row = 0; row < rowCount; row += 1) {
    const sourceTop = Math.round(
      horizontalBoundaries[row] * image.naturalHeight,
    );
    const sourceBottom =
      row === rowCount - 1
        ? image.naturalHeight
        : Math.round(horizontalBoundaries[row + 1] * image.naturalHeight);
    const cropHeight = Math.max(1, sourceBottom - sourceTop);

    for (let column = 0; column < columnCount; column += 1) {
      const sourceLeft = Math.round(
        verticalBoundaries[column] * image.naturalWidth,
      );
      const sourceRight =
        column === columnCount - 1
          ? image.naturalWidth
          : Math.round(verticalBoundaries[column + 1] * image.naturalWidth);
      const cropWidth = Math.max(1, sourceRight - sourceLeft);
      const canvas = document.createElement("canvas");
      canvas.width = cropWidth;
      canvas.height = cropHeight;
      const context = canvas.getContext("2d");

      if (!context) {
        throw new Error("浏览器当前无法处理图像裁切");
      }

      context.drawImage(
        image,
        sourceLeft,
        sourceTop,
        cropWidth,
        cropHeight,
        0,
        0,
        cropWidth,
        cropHeight,
      );

      const blob = await canvasToBlob(canvas);
      const persisted = await persistCropTile(
        blob,
        input.projectId,
        input.cropNodeId,
        row,
        column,
      );

      results.push({
        row,
        column,
        width: cropWidth,
        height: cropHeight,
        ratio: formatRatio(cropWidth, cropHeight),
        imageUrl: persisted.imageUrl,
        imageAsset: persisted.imageAsset,
      });
    }
  }

  return results;
}
