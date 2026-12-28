export const DEFAULT_IMAGE_CROP_ROWS = 2;
export const DEFAULT_IMAGE_CROP_COLUMNS = 2;
export const MIN_IMAGE_CROP_SEGMENTS = 1;
export const MAX_IMAGE_CROP_SEGMENTS = 6;
const MIN_CUT_GAP = 0.04;

export type CropGrid = {
  rowCount: number;
  columnCount: number;
  horizontalCuts: number[];
  verticalCuts: number[];
};

export type CutAxis = "horizontalCuts" | "verticalCuts";

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function clampCropSegmentCount(
  value: number | undefined,
  fallback = DEFAULT_IMAGE_CROP_ROWS,
) {
  if (!Number.isFinite(value)) {
    return fallback;
  }

  return clamp(
    Math.round(value as number),
    MIN_IMAGE_CROP_SEGMENTS,
    MAX_IMAGE_CROP_SEGMENTS,
  );
}

export function buildEvenlyDistributedCuts(segmentCount: number) {
  const safeSegmentCount = clampCropSegmentCount(segmentCount);
  return Array.from(
    { length: Math.max(0, safeSegmentCount - 1) },
    (_, index) => (index + 1) / safeSegmentCount,
  );
}

export function normalizeCropCuts(cuts: unknown, segmentCount: number) {
  const safeSegmentCount = clampCropSegmentCount(segmentCount);
  const targetLength = Math.max(0, safeSegmentCount - 1);
  const fallback = buildEvenlyDistributedCuts(safeSegmentCount);

  const numericCuts = Array.isArray(cuts)
    ? cuts.filter(
        (value): value is number =>
          typeof value === "number" && Number.isFinite(value),
      )
    : [];

  if (numericCuts.length !== targetLength) {
    return fallback;
  }

  const sortedCuts = [...numericCuts].sort((left, right) => left - right);
  const normalized: number[] = [];

  for (let index = 0; index < targetLength; index += 1) {
    const previous = normalized[index - 1] ?? 0;
    const remainingCuts = targetLength - index - 1;
    const lowerBound = previous + MIN_CUT_GAP;
    const upperBound = 1 - MIN_CUT_GAP * (remainingCuts + 1);
    const nextValue = clamp(
      sortedCuts[index] ?? fallback[index] ?? lowerBound,
      lowerBound,
      upperBound,
    );
    normalized.push(nextValue);
  }

  return normalized;
}

export function readCropGrid(data?: Record<string, unknown>): CropGrid {
  const rowCount = clampCropSegmentCount(
    typeof data?.rowCount === "number" ? data.rowCount : undefined,
    DEFAULT_IMAGE_CROP_ROWS,
  );
  const columnCount = clampCropSegmentCount(
    typeof data?.columnCount === "number" ? data.columnCount : undefined,
    DEFAULT_IMAGE_CROP_COLUMNS,
  );
  return {
    rowCount,
    columnCount,
    horizontalCuts: normalizeCropCuts(data?.horizontalCuts, rowCount),
    verticalCuts: normalizeCropCuts(data?.verticalCuts, columnCount),
  };
}

export function resizeGrid(
  grid: CropGrid,
  key: "rowCount" | "columnCount",
  count: number,
) {
  const next = clampCropSegmentCount(count, grid[key]);
  if (next === grid[key]) return grid;
  const axis = key === "rowCount" ? "horizontalCuts" : "verticalCuts";
  return { ...grid, [key]: next, [axis]: buildEvenlyDistributedCuts(next) };
}

export function cutLimits(cuts: number[], index: number) {
  return {
    min: (cuts[index - 1] ?? 0) + MIN_CUT_GAP,
    max: (cuts[index + 1] ?? 1) - MIN_CUT_GAP,
  };
}

export function moveCut(
  grid: CropGrid,
  axis: CutAxis,
  index: number,
  value: number,
) {
  const cuts = grid[axis];
  if (!Number.isFinite(value) || cuts[index] === undefined) return grid;
  const { min, max } = cutLimits(cuts, index);
  const next = clamp(value, min, max);
  if (next === cuts[index]) return grid;
  return { ...grid, [axis]: cuts.map((cut, i) => (i === index ? next : cut)) };
}
