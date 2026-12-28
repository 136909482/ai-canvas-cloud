import type { Edge, Node } from "@xyflow/react";
import { getCanvasNodeById } from "@/store/canvasConnectionSources";
import { isImageSourceNodeType, type PanoramaNodeData } from "@/types";
import { getWorkspaceAssetRelativePath } from "@/utils/workspaceImageAsset";

export function selectPanoramaSource(
  nodes: Node[],
  edges: Edge[],
  nodeId: string,
  data: PanoramaNodeData,
) {
  const candidate = getCanvasNodeById(nodes, data.sourceImageNodeId);
  if (
    candidate &&
    isImageSourceNodeType(candidate.type) &&
    edges.some((edge) => edge.source === candidate.id && edge.target === nodeId)
  ) {
    const upstream = readImage(candidate.data);
    if (upstream.assetPath || upstream.imageUrl) {
      return { ...upstream, connected: true };
    }
  }
  return { ...readImage(data), connected: false };
}

function readImage(data: Record<string, unknown>) {
  const assetPath = getWorkspaceAssetRelativePath(data.imageAsset);
  return {
    assetPath,
    // Refreshed signed previews must not reset the orientation of a cloud panorama.
    imageUrl:
      !assetPath && typeof data.imageUrl === "string" ? data.imageUrl : "",
    name: [
      data.customImageName,
      data.name,
      data.generatedImageTitle,
      data.label,
    ].find(
      (value): value is string =>
        typeof value === "string" && Boolean(value.trim()),
    ),
  };
}
