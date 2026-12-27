import type {
  AssetLibraryItem,
  AssetUrlResponse,
} from "@ai-canvas-cloud/contracts";
import { requestCloudJson } from "@/api/cloudApiClient";
import { useAuthStore } from "@/features/auth/useAuthStore";
import { createCloudAssetUrlCache } from "@/platform/cloud/cloudAssetUrlCache";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useHistoryStore } from "@/store/useHistoryStore";
import { useProjectStore } from "@/store/useProjectStore";
import { libraryItemToImageAsset } from "./model";
import { getImportedImageNodeSize } from "@/features/imageImport/imageImportSizing";
import { create } from "zustand";
import { useProjectDialogStore } from "@/store/useProjectDialogStore";

export const usePendingLibraryInsertion = create<{
  pending: { scope: string; item: AssetLibraryItem } | null;
}>(() => ({ pending: null }));
export function requestLibraryProject(item: AssetLibraryItem) {
  usePendingLibraryInsertion.setState({
    pending: { scope: getLibraryScope(), item },
  });
  useProjectDialogStore.getState().open();
}

export function getLibraryScope() {
  const session = useAuthStore.getState().session;
  return session ? `${session.user.id}:${session.workspace.id}` : "";
}
const urls = createCloudAssetUrlCache({
  loadAssetUrl: (id) =>
    requestCloudJson<AssetUrlResponse>(`/assets/${encodeURIComponent(id)}/url`),
});
useAuthStore.subscribe((state, previous) => {
  if (
    state.session?.user.id !== previous.session?.user.id ||
    state.session?.workspace.id !== previous.session?.workspace.id
  ) {
    urls.clear();
    draggedItem = null;
    usePendingLibraryInsertion.setState({ pending: null });
  }
});

export function resolveLibraryImage(id: string, refresh = false) {
  if (refresh) urls.invalidate(id);
  return urls.resolve(id);
}

let draggedItem: { scope: string; item: AssetLibraryItem } | null = null;
export function beginLibraryDrag(item: AssetLibraryItem) {
  draggedItem = { scope: getLibraryScope(), item };
}
export function getLibraryDragItem(id: string) {
  return draggedItem?.scope === getLibraryScope() && draggedItem.item.id === id
    ? draggedItem.item
    : null;
}
export function endLibraryDrag() {
  draggedItem = null;
}

export async function insertLibraryImage(
  item: AssetLibraryItem,
  position?: { x: number; y: number },
) {
  const projectId = useProjectStore.getState().activeProjectId;
  const scope = getLibraryScope();
  if (!projectId) throw new Error("请先选择或创建一个画布");
  if (item.state !== "active") throw new Error("请先恢复回收站中的图片");
  const imageUrl = await resolveLibraryImage(item.assetId);
  if (
    getLibraryScope() !== scope ||
    useProjectStore.getState().activeProjectId !== projectId
  )
    throw new Error("画布已切换，请重新添加图片");
  const naturalWidth = item.width ?? 320;
  const naturalHeight = item.height ?? 240;
  const { width, height } = getImportedImageNodeSize(
    naturalWidth,
    naturalHeight,
  );
  useHistoryStore.getState().runTracked(() => {
    const store = useCanvasStore.getState();
    const id = position
      ? store.addNodeByType("imageNode", position, "exact")
      : store.addImageNode();
    store.updateNodeData(id, {
      imageAsset: libraryItemToImageAsset(item),
      imageUrl,
      name: item.name,
      imageNaturalWidth: naturalWidth,
      imageNaturalHeight: naturalHeight,
      width,
      height,
    });
  });
}
