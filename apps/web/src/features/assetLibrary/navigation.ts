import { create } from "zustand";
import { canvasHref } from "@/features/home/homeActions";
import { useProjectStore } from "@/store/useProjectStore";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import { saveBeforeLibraryNavigation } from "./saveBeforeNavigation";
import { getLibraryScope } from "./runtime";

type CanvasPage = "canvas" | "assets";
export const useCanvasPage = create<{ page: CanvasPage; pending: boolean }>(
  () => ({
    page:
      typeof window !== "undefined" && window.location.pathname === "/assets"
        ? "assets"
        : "canvas",
    pending: false,
  }),
);

export async function navigateCanvasPage(page: CanvasPage, replace = false) {
  const current = useCanvasPage.getState();
  if (current.pending || current.page === page) return;
  const scope = getLibraryScope();
  useCanvasPage.setState({ pending: true });
  try {
    if (page === "assets") {
      const store = useProjectStore.getState();
      if (store.activeProjectId) {
        // The first queued call also waits for any automatic/manual save in flight.
        await saveBeforeLibraryNavigation(
          store.persistWorkspaceFile,
          () =>
            scope === getLibraryScope() &&
            useProjectStore.getState().hasPersistedChanges(),
        );
      }
    }
    if (scope !== getLibraryScope()) return;
    window.history[replace ? "replaceState" : "pushState"](
      {},
      "",
      page === "assets"
        ? "/assets"
        : canvasHref(useProjectStore.getState().activeProjectId),
    );
    useCanvasPage.setState({ page });
  } catch (error) {
    if (scope !== getLibraryScope()) return;
    useFeedbackStore.getState().notify({
      tone: "error",
      title: "无法打开资产管理",
      message: error instanceof Error ? error.message : "请保存画布后重试",
    });
  } finally {
    useCanvasPage.setState({ pending: false });
  }
}

export function handleCanvasPagePopState() {
  const target = window.location.pathname === "/assets" ? "assets" : "canvas";
  const current = useCanvasPage.getState().page;
  if (target === current) return;
  // Keep URL and rendered canvas together until the save has succeeded.
  window.history.replaceState(
    {},
    "",
    current === "assets"
      ? "/assets"
      : canvasHref(useProjectStore.getState().activeProjectId),
  );
  void navigateCanvasPage(target, true);
}
