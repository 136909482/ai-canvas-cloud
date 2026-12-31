import { create } from "zustand";
import { useAuthStore } from "@/features/auth/useAuthStore";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import { useProjectStore } from "@/store/useProjectStore";
import { flushSettledDrag } from "./projectAutosave";
import { flushProjectSaves } from "./serialSave";

export type CanvasPage = "canvas" | "assets";
export const useCanvasPage = create<{ page: CanvasPage; pending: boolean }>(
  () => ({
    page:
      typeof window !== "undefined" && window.location.pathname === "/assets"
        ? "assets"
        : "canvas",
    pending: false,
  }),
);

export async function saveBeforeNavigation(action: () => void | Promise<void>) {
  if (useCanvasPage.getState().pending) return;
  useCanvasPage.setState({ pending: true });
  try {
    flushSettledDrag();
    const { activeProjectId, persistWorkspaceFile } =
      useProjectStore.getState();
    const session = useAuthStore.getState().session;
    const isCurrent = () =>
      useProjectStore.getState().activeProjectId === activeProjectId &&
      useAuthStore.getState().session?.user.id === session?.user.id &&
      useAuthStore.getState().session?.workspace.id === session?.workspace.id;
    if (activeProjectId) {
      try {
        // Join the serial queue even when an earlier save already took the dirty batch.
        await flushProjectSaves(
          persistWorkspaceFile,
          () => isCurrent() && useProjectStore.getState().autosavePending,
        );
      } catch (error) {
        if (isCurrent() && !useProjectStore.getState().lastPersistenceError) {
          useFeedbackStore.getState().notify({
            tone: "error",
            title: "画布尚未保存，已暂停操作",
            message: error instanceof Error ? error.message : "请稍后重试。",
          });
        }
        return;
      }
    }
    if (isCurrent()) await action();
  } finally {
    useCanvasPage.setState({ pending: false });
  }
}
