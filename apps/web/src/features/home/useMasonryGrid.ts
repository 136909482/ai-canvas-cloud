import { useLayoutEffect, useRef } from "react";

// The feed has no intrinsic image dimensions. Span small grid rows as images,
// captions and column widths settle, keeping DOM and keyboard order intact.
export function useMasonryGrid(items: readonly unknown[] | null) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const grid = ref.current;
    if (!grid || !items) return;
    const style = getComputedStyle(grid);
    const observer = new ResizeObserver((entries) => {
      const gap = parseFloat(style.columnGap);
      const step = parseFloat(style.gridAutoRows);
      for (const { target, borderBoxSize } of entries) {
        const rows = Math.ceil((borderBoxSize[0].blockSize + gap) / step);
        (target as HTMLElement).style.setProperty("--rows", String(rows));
      }
    });
    for (const card of grid.children) observer.observe(card);
    return () => observer.disconnect();
  }, [items]);
  return ref;
}
