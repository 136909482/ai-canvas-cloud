import { useEffect } from "react";
import { useProjectStore } from "@/store/useProjectStore";
import { useProjectDialogStore } from "@/store/useProjectDialogStore";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import {
  getLibraryScope,
  insertLibraryImage,
  usePendingLibraryInsertion,
} from "./runtime";
import { navigateCanvasPage } from "./navigation";

// Kept outside the picker: clicking the project dialog closes the floating panel.
export function LibraryInsertionHost() {
  const pending = usePendingLibraryInsertion((state) => state.pending);
  const open = useProjectDialogStore((state) => state.isOpen);
  const projectId = useProjectStore((state) => state.activeProjectId);
  const ready = useProjectStore((state) => state.isReady);
  useEffect(() => {
    if (!pending || open || !ready) return;
    usePendingLibraryInsertion.setState({ pending: null });
    if (!projectId || pending.scope !== getLibraryScope()) return;
    void insertLibraryImage(pending.item)
      .then(async () => {
        if (pending.scope !== getLibraryScope()) return;
        await navigateCanvasPage("canvas");
        useFeedbackStore.getState().notify({
          tone: "success",
          title: "已添加到画布",
          message: pending.item.name,
        });
      })
      .catch((error: unknown) => {
        if (pending.scope === getLibraryScope())
          useFeedbackStore.getState().notify({
            tone: "error",
            title: "图片添加失败",
            message: error instanceof Error ? error.message : "请重试",
          });
      });
  }, [pending, open, projectId, ready]);
  return null;
}
