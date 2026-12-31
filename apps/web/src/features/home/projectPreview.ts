import type { ProjectPreviewNode } from "@ai-canvas-cloud/contracts";

const clamp = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, n));

// Place a box on one side of the midpoint, leaving a narrow gap between boxes.
function fitHalf(
  center: number,
  size: number,
  midpoint: number,
  second: boolean,
) {
  return second
    ? Math.max(center, midpoint + 1 + size / 2)
    : Math.min(center, midpoint - 1 - size / 2);
}

// A 100 × 70 view of the canvas above the caption. Keep distant image nodes
// legible by compressing large gaps, without loading the entire graph.
export function layoutProjectPreview(nodes: ProjectPreviewNode[]) {
  const images = new Set<string>();
  const visible = nodes.filter(({ assetId }) => {
    if (!assetId) return true;
    if (images.size >= 4 || images.has(assetId)) return false;
    images.add(assetId);
    return true;
  });
  if (!visible.length) return [];

  const left = Math.min(...visible.map((node) => node.x));
  const top = Math.min(...visible.map((node) => node.y));
  const width = Math.max(...visible.map((node) => node.x + node.width)) - left;
  const height = Math.max(...visible.map((node) => node.y + node.height)) - top;
  const scale = Math.min(100 / width, 70 / height);

  const boxes = visible.map((node) => {
    const x = 50 + (node.x - left + (node.width - width) / 2) * scale;
    const y = 35 + (node.y - top + (node.height - height) / 2) * scale;
    const w = node.assetId
      ? clamp(node.width * scale, 34, images.size > 1 ? 46 : 86)
      : clamp(node.width * scale, 14, 48);
    const h = node.assetId
      ? clamp(node.height * scale, 26, images.size > 1 ? 32 : 62)
      : clamp(node.height * scale, 11, 32);
    return {
      node,
      x: clamp(x, w / 2, 100 - w / 2),
      y: clamp(y, h / 2, 70 - h / 2),
      w,
      h,
    };
  });

  // For overlapping photos, preserve the row and column order in two bands.
  const photos = boxes.filter((box) => box.node.assetId);
  const crowded = photos.some((a, i) =>
    photos
      .slice(i + 1)
      .some(
        (b) =>
          Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 2 &&
          Math.abs(a.y - b.y) < (a.h + b.h) / 2 + 2,
      ),
  );
  if (crowded) {
    photos.sort((a, b) => a.y - b.y);
    for (let i = 0; i < photos.length; i += 2) {
      const row = photos.slice(i, i + 2).sort((a, b) => a.x - b.x);
      row.forEach((box, j) => {
        if (row.length === 2) box.x = fitHalf(box.x, box.w, 50, j === 1);
        if (photos.length > 2) box.y = fitHalf(box.y, box.h, 35, i > 0);
      });
    }
  }

  return boxes.map(({ node, x, y, w, h }) => ({
    node,
    style: {
      left: `${x - w / 2}%`,
      top: `${((y - h / 2) / 70) * 100}%`,
      width: `${w}%`,
      height: `${(h / 70) * 100}%`,
    },
  }));
}
