import { getPreferredSelectableModelEntryId } from "@/features/settings/nodeModelSelection";
import {
  getManualNodeRegistration,
  type ManualCanvasNodeType,
} from "@/features/nodeRegistry/protocol";
import { useSettingsStore } from "./useSettingsStore";
import { sanitizeNodeForPersistence } from "./canvasSnapshotSanitizers";
import type { CanvasSnapshot } from "@/types";

export function buildStarterCanvas(
  type: ManualCanvasNodeType,
  projectId: string,
  prompt: string,
): CanvasSnapshot {
  const { width, height } = getManualNodeRegistration(type).size;
  const node = buildConfiguredNode(type, projectId, {
    x: Math.round((window.innerWidth - width) / 2),
    y: Math.round((window.innerHeight - height) / 2),
  });
  // Seed known dimensions so React Flow's first measurement doesn't enqueue another save.
  const starter = sanitizeNodeForPersistence({
    ...node,
    data: prompt ? { ...node.data, prompt } : node.data,
    measured: { width, height },
  });
  return { nodes: [starter], edges: [] };
}

export function buildConfiguredNode(
  type: ManualCanvasNodeType,
  id: string,
  position: { x: number; y: number },
) {
  const registration = getManualNodeRegistration(type);
  const newNode = registration.build(id, position, registration.size);
  const defaultModelCategory =
    type === "generateNode" ||
    type === "entourageNode" ||
    type === "interiorRefurnishNode"
      ? "image"
      : type === "videoGenerateNode"
        ? "video"
        : type === "llmFileNode" || type === "textNode"
          ? "chat"
          : null;
  return defaultModelCategory
    ? {
        ...newNode,
        data: {
          ...newNode.data,
          model: getPreferredSelectableModelEntryId(
            useSettingsStore.getState().config,
            defaultModelCategory,
          ),
          ...(type === "entourageNode" || type === "interiorRefurnishNode"
            ? {
                [type === "entourageNode"
                  ? "plannerModel"
                  : "recognitionModel"]: getPreferredSelectableModelEntryId(
                  useSettingsStore.getState().config,
                  "chat",
                ),
              }
            : {}),
        },
      }
    : newNode;
}
