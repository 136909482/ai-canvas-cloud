// One pixel of border on either side of the image.
export const IMAGE_NODE_BORDER_SIZE = 2;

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
