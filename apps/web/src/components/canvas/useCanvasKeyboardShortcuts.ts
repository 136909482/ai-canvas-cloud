import { useEffect, useRef, type MutableRefObject } from "react";
import { useReactFlow } from "@xyflow/react";
import { importImageFile } from "@/features/imageImport/runtime";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import { useHistoryStore } from "@/store/useHistoryStore";
import { useProjectStore } from "@/store/useProjectStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import {
  CANVAS_NODE_CLIPBOARD_TYPE,
  CANVAS_NODE_CLIPBOARD_TEXT,
  getClipboardImageFiles,
} from "./canvasClipboard";
import {
  getCanvasNodeIdFromTarget,
  getSelectedReactFlowNodeIdFromDom,
  isEditableTarget,
  shouldIgnoreCanvasPaste,
} from "./canvasDomUtils";

interface CanvasKeyboardShortcutOptions {
  flushPendingNodeDragRef: MutableRefObject<(() => void) | null>;
  lastPointerDownNodeIdRef: MutableRefObject<string | null>;
}

function syncFallbackSelection(
  lastPointerDownNodeIdRef: MutableRefObject<string | null>,
) {
  const canvasState = useCanvasStore.getState();
  const selectedNodeCount = canvasState.nodes.reduce(
    (count, node) => count + (node.selected ? 1 : 0),
    0,
  );
  const selectedNodeId =
    selectedNodeCount === 0
      ? (getSelectedReactFlowNodeIdFromDom() ??
        lastPointerDownNodeIdRef.current)
      : null;

  if (selectedNodeId) {
    canvasState.selectNode(selectedNodeId);
  }
}

export function useCanvasKeyboardShortcuts({
  flushPendingNodeDragRef,
  lastPointerDownNodeIdRef,
}: CanvasKeyboardShortcutOptions) {
  const { screenToFlowPosition } = useReactFlow();
  const pointerPositionRef = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const trackPointer = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".react-flow")
      )
        pointerPositionRef.current = { x: event.clientX, y: event.clientY };
      else pointerPositionRef.current = null;
    };
    document.addEventListener("pointermove", trackPointer, { passive: true });
    return () => document.removeEventListener("pointermove", trackPointer);
  }, []);

  useEffect(() => {
    const handlePointerDownCapture = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".react-flow")
      )
        pointerPositionRef.current = { x: event.clientX, y: event.clientY };
      lastPointerDownNodeIdRef.current = getCanvasNodeIdFromTarget(
        event.target,
      );
    };

    document.addEventListener("pointerdown", handlePointerDownCapture, true);
    return () =>
      document.removeEventListener(
        "pointerdown",
        handlePointerDownCapture,
        true,
      );
  }, [lastPointerDownNodeIdRef]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isEditable = isEditableTarget(event.target);
      const isModifierPressed = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const historyState = useHistoryStore.getState();

      if (key === "delete" && !isEditable) {
        flushPendingNodeDragRef.current?.();
        historyState.runTracked(
          useCanvasStore.getState().deleteSelectedElements,
        );
        return;
      }

      if (key === "c" && !isModifierPressed && !isEditable) {
        flushPendingNodeDragRef.current?.();
        syncFallbackSelection(lastPointerDownNodeIdRef);

        const arranged = historyState.runTracked(() =>
          useCanvasStore.getState().arrangeConnectedGraphFromSelection(),
        );
        if (arranged) {
          event.preventDefault();
        }
        return;
      }

      if (!isModifierPressed || isEditable) {
        return;
      }

      if (key === "z" && event.shiftKey) {
        if (historyState.canRedo()) {
          event.preventDefault();
          historyState.redo();
        }
        return;
      }

      if (key === "z") {
        if (historyState.canUndo()) {
          event.preventDefault();
          historyState.undo();
        }
        return;
      }

      if (key === "y") {
        if (historyState.canRedo()) {
          event.preventDefault();
          historyState.redo();
        }
        return;
      }

      if (key === "d") {
        flushPendingNodeDragRef.current?.();
        const duplicatedNodeId = historyState.runTracked(() =>
          useCanvasStore.getState().duplicateSelectedNode(),
        );
        if (duplicatedNodeId) {
          event.preventDefault();
        }
        return;
      }
    };

    const handleCopy = (event: ClipboardEvent) => {
      if (shouldIgnoreCanvasPaste(event) || !event.clipboardData) return;
      flushPendingNodeDragRef.current?.();
      syncFallbackSelection(lastPointerDownNodeIdRef);
      const id = useCanvasStore.getState().copySelectedNode();
      if (!id) return;
      event.clipboardData.setData(CANVAS_NODE_CLIPBOARD_TYPE, id);
      event.clipboardData.setData("text/plain", CANVAS_NODE_CLIPBOARD_TEXT);
      event.preventDefault();
    };

    const handlePaste = (event: ClipboardEvent) => {
      if (shouldIgnoreCanvasPaste(event)) {
        return;
      }

      flushPendingNodeDragRef.current?.();
      syncFallbackSelection(lastPointerDownNodeIdRef);

      const imageFiles = getClipboardImageFiles(event.clipboardData);
      if (imageFiles.length > 0) {
        event.preventDefault();
        useHistoryStore.getState().commitTransaction();
        const projectId = useProjectStore.getState().activeProjectId;
        const notify = useFeedbackStore.getState().notify;
        if (!projectId) {
          notify({ tone: "info", title: "请先创建或打开项目，再粘贴图片" });
          return;
        }
        const bounds = document
          .querySelector(".react-flow")
          ?.getBoundingClientRect();
        if (!bounds) return;
        const position = screenToFlowPosition(
          pointerPositionRef.current ?? {
            x: bounds.left + bounds.width / 2,
            y: bounds.top + bounds.height / 2,
          },
        );
        const workspaceConfigured =
          useSettingsStore.getState().runtime.workspaceConfigured;
        void (async () => {
          for (const [index, file] of imageFiles.entries()) {
            if (useProjectStore.getState().activeProjectId !== projectId)
              return;
            try {
              const image = await importImageFile(
                file,
                workspaceConfigured,
                projectId,
              );
              if (useProjectStore.getState().activeProjectId !== projectId)
                return;
              // Finish any edit made while upload was pending before adding an undo step.
              useHistoryStore.getState().commitTransaction();
              useHistoryStore.getState().runTracked(() => {
                const store = useCanvasStore.getState();
                const id = store.addImageNode({
                  x: position.x + index * 32,
                  y: position.y + index * 32,
                });
                store.updateNodeData(id, {
                  imageUrl: image.imageUrl,
                  imageAsset: image.imageAsset,
                  name: image.name,
                  imageNaturalWidth: image.naturalWidth,
                  imageNaturalHeight: image.naturalHeight,
                  width: image.width,
                  height: image.height,
                });
              });
            } catch (error) {
              notify({
                tone: "error",
                title: "图片粘贴失败",
                message: error instanceof Error ? error.message : "请稍后重试",
              });
            }
          }
        })();
        return;
      }

      const canvasState = useCanvasStore.getState();
      const copiedId = event.clipboardData?.getData(CANVAS_NODE_CLIPBOARD_TYPE);
      if (
        !canvasState.copiedNode ||
        (copiedId
          ? copiedId !== canvasState.copiedNode.id
          : event.clipboardData?.getData("text/plain") !==
            CANVAS_NODE_CLIPBOARD_TEXT)
      )
        return;
      const position =
        !canvasState.nodes.some((node) => node.selected) &&
        pointerPositionRef.current
          ? screenToFlowPosition(pointerPositionRef.current)
          : undefined;
      const pastedNodeId = useHistoryStore
        .getState()
        .runTracked(() => canvasState.pasteCopiedNode(position));
      if (!pastedNodeId) {
        return;
      }

      event.preventDefault();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("copy", handleCopy);
    window.addEventListener("paste", handlePaste);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("copy", handleCopy);
      window.removeEventListener("paste", handlePaste);
    };
  }, [flushPendingNodeDragRef, lastPointerDownNodeIdRef, screenToFlowPosition]);
}
