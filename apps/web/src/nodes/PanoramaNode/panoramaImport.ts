import type { Edge, Node } from "@xyflow/react";
import { createStore, type StoreApi } from "zustand";
import type {
  importImageFile,
  ImportedImageResult,
} from "@/features/imageImport/runtime";
import { getCanvasNodeById } from "@/store/canvasConnectionSources";
import type { PanoramaNodeData } from "@/types";
import { selectPanoramaSource } from "./panoramaSource";

type ReadableStore<State> = Pick<StoreApi<State>, "getState" | "subscribe">;

export function createPanoramaImportStore({
  projectStore,
  canvasStore,
  isWorkspaceConfigured,
  importImage,
  commitImage,
}: {
  projectStore: ReadableStore<{ activeProjectId: string | null }>;
  canvasStore: ReadableStore<{ nodes: Node[]; edges: Edge[] }>;
  isWorkspaceConfigured: () => boolean;
  importImage: typeof importImageFile;
  commitImage: (nodeId: string, image: ImportedImageResult) => void;
}) {
  return createStore<{
    pendingNodeIds: ReadonlySet<string>;
    importFile: (nodeId: string, file: File) => Promise<void>;
  }>((set, get) => ({
    pendingNodeIds: new Set(),
    async importFile(nodeId, file) {
      const projectId = projectStore.getState().activeProjectId;
      const canImport = () => {
        if (projectStore.getState().activeProjectId !== projectId) return false;
        const { nodes, edges } = canvasStore.getState();
        const node = getCanvasNodeById(nodes, nodeId);
        return (
          node?.type === "panoramaNode" &&
          !selectPanoramaSource(
            nodes,
            edges,
            nodeId,
            node.data as PanoramaNodeData,
          ).connected
        );
      };
      if (get().pendingNodeIds.has(nodeId) || !canImport()) return;

      const controller = new AbortController();
      const cancelIfUnavailable = () => {
        if (!canImport()) controller.abort();
      };
      const stopWatchingProject = projectStore.subscribe((state, previous) => {
        if (state.activeProjectId !== previous.activeProjectId)
          cancelIfUnavailable();
      });
      const stopWatchingCanvas = canvasStore.subscribe((state, previous) => {
        if (state.nodes !== previous.nodes || state.edges !== previous.edges) {
          cancelIfUnavailable();
        }
      });

      try {
        set(({ pendingNodeIds }) => ({
          pendingNodeIds: new Set(pendingNodeIds).add(nodeId),
        }));
        const imported = await importImage(
          file,
          projectId !== null && isWorkspaceConfigured(),
          projectId,
          {
            signal: controller.signal,
            deferLibraryEnrollment: projectId !== null,
          },
        );
        cancelIfUnavailable();
        controller.signal.throwIfAborted();
        commitImage(nodeId, imported);
      } catch (error) {
        if (!controller.signal.aborted) throw error;
      } finally {
        stopWatchingProject();
        stopWatchingCanvas();
        set(({ pendingNodeIds }) => {
          const next = new Set(pendingNodeIds);
          next.delete(nodeId);
          return { pendingNodeIds: next };
        });
      }
    },
  }));
}
