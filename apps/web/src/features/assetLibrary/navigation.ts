import { canvasHref } from "@/features/home/homeActions";
import { useProjectStore } from "@/store/useProjectStore";
import {
  saveBeforeNavigation,
  useCanvasPage,
  type CanvasPage,
} from "@/features/projectManager/saveBeforeNavigation";

export { useCanvasPage };

export async function navigateCanvasPage(page: CanvasPage, replace = false) {
  const current = useCanvasPage.getState();
  if (current.pending || current.page === page) return;
  const navigate = () => {
    window.history[replace ? "replaceState" : "pushState"](
      {},
      "",
      page === "assets"
        ? "/assets"
        : canvasHref(useProjectStore.getState().activeProjectId),
    );
    useCanvasPage.setState({ page });
  };
  if (page === "assets") await saveBeforeNavigation(navigate);
  else navigate();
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
