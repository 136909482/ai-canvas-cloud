import type { Node, Edge } from "@xyflow/react";
import type { WorkspaceImageAsset } from "../../types";
import { isImageSourceNodeType } from "../../types";
import { getCloudAssetIdFromRelativePath } from "../../platform/cloud/cloudAssetUrlCache.ts";
import type { ChatReference } from "./types";

export function selectedChatReferences(nodes: Node[]) {
  const references: ChatReference[] = [];
  let unsupported = 0;
  for (const node of nodes.filter((item) => item.selected)) {
    const label =
      typeof node.data.name === "string" && node.data.name
        ? node.data.name
        : typeof node.data.label === "string"
          ? node.data.label
          : node.type === "textNode"
            ? "文本节点"
            : "图片节点";
    if (["textNode", "llmOutputTextNode"].includes(node.type ?? "")) {
      const text =
        typeof node.data.text === "string"
          ? node.data.text
          : typeof node.data.outputText === "string"
            ? node.data.outputText
            : "";
      if (text.trim())
        references.push({
          id: crypto.randomUUID(),
          nodeId: node.id,
          label,
          kind: "text",
          text,
        });
      else unsupported++;
    } else if (isImageSourceNodeType(node.type)) {
      const asset = node.data.imageAsset as WorkspaceImageAsset | undefined;
      const assetId =
        asset?.assetId ??
        getCloudAssetIdFromRelativePath(asset?.relativePath ?? "");
      if (assetId)
        references.push({
          id: crypto.randomUUID(),
          nodeId: node.id,
          label,
          kind: "image",
          assetId,
        });
      else unsupported++;
    } else unsupported++;
  }
  return { references, unsupported };
}
export function promptTarget(nodes: Node[], edges: Edge[]) {
  const selected = nodes.filter((node) => node.selected);
  if (
    selected.length !== 1 ||
    !["generateNode", "videoGenerateNode"].includes(selected[0].type ?? "")
  )
    return null;
  const node = selected[0];
  // Connected text owns the derived prompt; do not overwrite or silently disconnect it.
  const derived = edges.some(
    (edge) =>
      edge.target === node.id &&
      nodes.some(
        (source) =>
          source.id === edge.source &&
          ["textNode", "llmOutputTextNode", "interiorDesignNode"].includes(
            source.type ?? "",
          ),
      ),
  );
  return derived ? null : node;
}
