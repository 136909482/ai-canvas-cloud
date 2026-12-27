import type {
  AssetLibraryBatchRequest,
  AssetLibraryFolder,
  AssetLibraryItem,
  AssetLibraryItemsResponse,
  AssetLibraryListQuery,
  UpdateAssetLibraryItemRequest,
} from "@ai-canvas-cloud/contracts";
import { requestCloudJson } from "@/api/cloudApiClient";

const root = "/asset-library";

export function buildLibraryQuery(query: AssetLibraryListQuery) {
  const params = new URLSearchParams();
  if (query.cursor) params.set("cursor", query.cursor);
  if (query.search?.trim()) params.set("search", query.search.trim());
  if (query.folderId !== undefined)
    params.set("folderId", query.folderId ?? "unclassified");
  if (query.favorite !== undefined)
    params.set("favorite", String(query.favorite));
  if (query.state) params.set("state", query.state);
  params.set("limit", String(query.limit ?? 60));
  return params.toString();
}

export const libraryApi = {
  list: (query: AssetLibraryListQuery, signal?: AbortSignal) =>
    requestCloudJson<AssetLibraryItemsResponse>(
      `${root}/items?${buildLibraryQuery(query)}`,
      { signal },
    ),
  folders: (signal?: AbortSignal) =>
    requestCloudJson<{ folders: AssetLibraryFolder[] }>(`${root}/folders`, {
      signal,
    }),
  update: (id: string, input: UpdateAssetLibraryItemRequest) =>
    requestCloudJson<{ item: AssetLibraryItem }>(
      `${root}/items/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      },
    ),
  batch: (input: AssetLibraryBatchRequest) =>
    requestCloudJson<{ items: AssetLibraryItem[] }>(`${root}/items/batch`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  createFolder: (name: string, idempotencyKey: string) =>
    requestCloudJson<{ folder: AssetLibraryFolder }>(`${root}/folders`, {
      method: "POST",
      body: JSON.stringify({ name, idempotencyKey }),
    }),
  renameFolder: (id: string, name: string) =>
    requestCloudJson<{ folder: AssetLibraryFolder }>(
      `${root}/folders/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ name }),
      },
    ),
  deleteFolder: (id: string) =>
    requestCloudJson<{ ok: true }>(
      `${root}/folders/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),
};
