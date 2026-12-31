import type { ImageNodeData } from "@/types";

// One pixel of border on either side of the image.
export const IMAGE_NODE_BORDER_SIZE = 2;
export const IMAGE_RESIZE_MIN = 180;
export const IMAGE_RESIZE_MAX = 800;

function getStoredImageDimension(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return Math.round(value);
    }
  }
  return 0;
}

export function getStoredImageSize(data: Partial<ImageNodeData>) {
  const width = getStoredImageDimension(
    data.imageAsset?.originalWidth,
    data.imageNaturalWidth,
    data.imageWidth,
  );
  const height = getStoredImageDimension(
    data.imageAsset?.originalHeight,
    data.imageNaturalHeight,
    data.imageHeight,
  );
  return width && height ? { width, height } : null;
}

function clampImageSize(value: number) {
  return Math.max(
    IMAGE_RESIZE_MIN,
    Math.min(IMAGE_RESIZE_MAX, Math.round(value)),
  );
}

export function getResizedImageBox(
  data: Partial<ImageNodeData>,
  origin: { x: number; y: number },
  box: { x: number; y: number; width: number; height: number },
  snapToHeight = false,
) {
  const natural = getStoredImageSize(data);
  const border = IMAGE_NODE_BORDER_SIZE;
  let width = clampImageSize(box.width);
  let height = clampImageSize(box.height);
  if (natural) {
    const aspect = natural.width / natural.height;
    if (snapToHeight) {
      width = clampImageSize((height - border) * aspect + border);
    } else {
      height = clampImageSize((width - border) / aspect + border);
    }
  }
  // Round to the same pixels as the DOM measurement, keeping the opposite
  // corner fixed when the user pulls the left or top edge.
  return {
    x: box.x === origin.x ? origin.x : box.x + box.width - width,
    y: box.y === origin.y ? origin.y : box.y + box.height - height,
    width,
    height,
  };
}

export function getImportedImageNodeSize(
  naturalWidth: number,
  naturalHeight: number,
) {
  const aspectRatio = naturalWidth / naturalHeight;
  const MAX_SIZE = 500;
  const MIN_SIZE = 100;
  let imgDisplayWidth: number;
  let imgDisplayHeight: number;

  if (naturalWidth >= naturalHeight) {
    imgDisplayWidth = MAX_SIZE;
    imgDisplayHeight = MAX_SIZE / aspectRatio;
  } else {
    imgDisplayHeight = MAX_SIZE;
    imgDisplayWidth = MAX_SIZE * aspectRatio;
  }

  if (imgDisplayWidth < MIN_SIZE) {
    imgDisplayWidth = MIN_SIZE;
    imgDisplayHeight = MIN_SIZE / aspectRatio;
  }
  if (imgDisplayHeight < MIN_SIZE) {
    imgDisplayHeight = MIN_SIZE;
    imgDisplayWidth = MIN_SIZE * aspectRatio;
  }

  return {
    width: Math.round(imgDisplayWidth + IMAGE_NODE_BORDER_SIZE),
    height: Math.round(imgDisplayHeight + IMAGE_NODE_BORDER_SIZE),
  };
}

// Earlier image cards saved ten extra pixels around the image content.
export function getLegacyImportedImageNodeSize(
  naturalWidth: number,
  naturalHeight: number,
) {
  const { width, height } = getImportedImageNodeSize(
    naturalWidth,
    naturalHeight,
  );
  return { width: width + 10, height: height + 10 };
}
