import type {
  AssetPurpose,
  AssetReferenceRole,
  ProjectGraphNode,
} from "@ai-canvas-cloud/contracts";
import { extractNodeAssetReferences } from "../project-graph/assetReferences.js";

export function importedAssetPurpose(
  asset: { assetKind: string; mimeType: string },
  roles: ReadonlySet<AssetReferenceRole>,
): AssetPurpose | "legacy" {
  if (asset.mimeType.startsWith("video/")) return "video";
  if (roles.has("mask")) return "mask";
  if (asset.assetKind === "thumbnail" || roles.has("thumbnail"))
    return "thumbnail";
  if (asset.assetKind === "preview" || roles.has("preview")) return "preview";
  return roles.has("source") || roles.has("result") ? "image" : "legacy";
}

export function importedAssetRoles(
  nodes: Pick<ProjectGraphNode, "nodeType" | "data">[],
) {
  const roles = new Map<string, Set<AssetReferenceRole>>();
  for (const node of nodes)
    for (const reference of extractNodeAssetReferences(node)) {
      const values =
        roles.get(reference.assetId) ?? new Set<AssetReferenceRole>();
      values.add(reference.referenceRole);
      roles.set(reference.assetId, values);
    }
  return roles;
}

/** Pairs come only from an explicit original/thumbnail object in the validated graph. */
export function importedThumbnailPairs(
  nodes: Pick<ProjectGraphNode, "data">[],
) {
  const pairs = new Map<string, { parentId: string; childId: string }>();
  const locator = (value: unknown) =>
    typeof value === "string" && /^cloud-assets\/[0-9a-f-]{36}$/i.test(value)
      ? value.slice(13).toLowerCase()
      : null;
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    const object = value as Record<string, unknown>;
    const parentId =
      locator(object.relativePath) ??
      (typeof object.assetId === "string"
        ? object.assetId.toLowerCase()
        : null);
    const childId = locator(object.thumbnailRelativePath);
    if (parentId && childId && parentId !== childId)
      pairs.set(`${parentId}:${childId}`, { parentId, childId });
    Object.values(object).forEach(visit);
  };
  nodes.forEach((node) => visit(node.data));
  return [...pairs.values()].sort((a, b) =>
    a.parentId.localeCompare(b.parentId),
  );
}
