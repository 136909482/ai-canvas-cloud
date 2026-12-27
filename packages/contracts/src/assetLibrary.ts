import type { AssetKind } from "./index.js";

export const ASSET_LIBRARY_PAGE_SIZE = 60;
export const ASSET_LIBRARY_MAX_BATCH = 100;
export const ASSET_LIBRARY_FOLDER_NAME_MAX = 80;
export const ASSET_LIBRARY_ITEM_NAME_MAX = 255;

export interface AssetLibraryItem {
  id: string;
  assetId: string;
  thumbnailAssetId: string | null;
  name: string;
  folderId: string | null;
  favorite: boolean;
  state: "active" | "trash";
  collectedAt: string;
  updatedAt: string;
  trashedAt: string | null;
  trashExpiresAt: string | null;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  source: AssetKind;
}
export interface AssetLibraryItemsResponse {
  items: AssetLibraryItem[];
  nextCursor: string | null;
}
export interface AssetLibraryListQuery {
  cursor?: string;
  limit?: number;
  search?: string;
  /** Omit for all folders; null means unclassified. */
  folderId?: string | null;
  favorite?: boolean;
  state?: "active" | "trash";
}
export interface UpdateAssetLibraryItemRequest {
  name?: string;
  folderId?: string | null;
  favorite?: boolean;
}
export type AssetLibraryBatchRequest = { ids: string[] } & (
  | { action: "move"; folderId: string | null }
  | { action: "favorite"; favorite: boolean }
  | { action: "trash" | "restore" }
);
export interface AssetLibraryFolder {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}
export interface CreateAssetLibraryFolderRequest {
  name: string;
  idempotencyKey: string;
}
