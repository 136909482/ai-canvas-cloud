import type { CanvasSnapshot } from "@/types";

const QUIET_MS = 1_000;
export const FLUSH_SETTLED_DRAG = "canvas-flush-settled-drag";

export function flushSettledDrag() {
  window.dispatchEvent(new Event(FLUSH_SETTLED_DRAG));
}

const TRANSIENT_FIELDS = new Set([
  "selected",
  "measured",
  "dragging",
  "resizing",
]);

// Compare immutable node/edge fields without cloning a project on each keystroke.
function changed<T extends object>(current: T[], previous: T[]) {
  if (current === previous) return false;
  if (current.length !== previous.length) return true;
  return current.some((item, index) => {
    const before = previous[index];
    if (item === before) return false;
    for (const key in item) {
      if (!TRANSIENT_FIELDS.has(key) && item[key] !== before[key]) return true;
    }
    for (const key in before) {
      if (!TRANSIENT_FIELDS.has(key) && !(key in item)) return true;
    }
    return false;
  });
}

export function isEditingGeometry({ nodes }: CanvasSnapshot) {
  return nodes.some((node) => node.dragging || node.resizing);
}

export function hasCanvasEdit(
  current: CanvasSnapshot,
  previous: CanvasSnapshot,
) {
  return (
    isEditingGeometry(previous) ||
    changed(current.nodes, previous.nodes) ||
    changed(current.edges, previous.edges)
  );
}

// Continuous edits may move the quiet deadline but never the first edit's limit.
export function createAutosaveTimer(save: () => void, maxWaitMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline: number | undefined;
  let immediate = false;

  function cancel() {
    clearTimeout(timer);
    timer = undefined;
    deadline = undefined;
    immediate = false;
  }

  function schedule(delayMs = QUIET_MS) {
    const now = Date.now();
    if (immediate) return;
    deadline ??= now + maxWaitMs;
    const delay = Math.max(0, Math.min(delayMs, deadline - now));
    immediate = delay === 0;
    clearTimeout(timer);
    timer = setTimeout(() => {
      cancel();
      save();
    }, delay);
  }

  return { schedule, cancel };
}

export function hasGraphDeletion(
  current: CanvasSnapshot,
  previous: CanvasSnapshot,
) {
  if (
    current.nodes.length < previous.nodes.length ||
    current.edges.length < previous.edges.length
  ) {
    return true;
  }

  const currentNodeIds = new Set(current.nodes.map((node) => node.id));
  if (previous.nodes.some((node) => !currentNodeIds.has(node.id))) {
    return true;
  }

  const currentEdgeIds = new Set(current.edges.map((edge) => edge.id));
  return previous.edges.some((edge) => !currentEdgeIds.has(edge.id));
}
