import type { DbClient } from "../../db/postgres.js";
import { AuthServiceError } from "../auth/service.js";
import {
  assertWorkspaceStorageCapacity,
  billableAssetPredicate,
  lockWorkspaceStorageQuota,
  readWorkspaceStorageUsage,
} from "../workspaces/usage.js";

/** Caller holds the workspace lock before any project, upload, task or asset locks. */
export async function lockLibraryAssets(
  client: DbClient,
  workspaceId: string,
  assetIds: string[],
) {
  const ids = [...new Set(assetIds)].sort();
  if (!ids.length) return;
  await client.query(
    `SELECT id FROM assets WHERE workspace_id=$1 AND (id=ANY($2::uuid[]) OR id IN (
    SELECT child_asset_id FROM asset_derivatives WHERE workspace_id=$1 AND parent_asset_id=ANY($2::uuid[])
  )) ORDER BY id FOR UPDATE`,
    [workspaceId, ids],
  );
}

/** Never modifies user organization or enrollment tombstones on a retry. */
export async function enrollCompletedLibraryImages(
  client: DbClient,
  workspaceId: string,
  assetIds: string[],
  options: { folderId?: string | null } = {},
) {
  if (!assetIds.length) return;
  await lockWorkspaceStorageQuota(client, workspaceId);
  await lockLibraryAssets(client, workspaceId, assetIds);
  const candidates = await client.query<{
    id: string;
    original_file_name: string | null;
  }>(
    `
    SELECT a.id::text, a.original_file_name
    FROM assets a JOIN workspaces w ON w.id=a.workspace_id AND w.type='personal'
    WHERE a.workspace_id=$1 AND a.id=ANY($2::uuid[])
      AND a.status='completed' AND a.deleted_at IS NULL
      AND a.library_purpose='image' AND a.mime_type LIKE 'image/%'
      AND NOT EXISTS (SELECT 1 FROM asset_library_items i WHERE i.workspace_id=a.workspace_id AND i.asset_id=a.id)
    ORDER BY a.id`,
    [workspaceId, [...new Set(assetIds)]],
  );
  const byteResult = await client.query<{ bytes: string }>(
    `SELECT COALESCE(SUM(a.byte_size),0)::text AS bytes FROM assets a
    WHERE a.workspace_id=$1 AND a.status='completed' AND a.deleted_at IS NULL
      AND (a.id=ANY($2::uuid[]) OR EXISTS (SELECT 1 FROM asset_derivatives d WHERE d.workspace_id=a.workspace_id AND d.child_asset_id=a.id AND d.parent_asset_id=ANY($2::uuid[])))
      AND NOT ${billableAssetPredicate("a")}`,
    [workspaceId, candidates.rows.map((row) => row.id)],
  );
  const extraBytes = Number(byteResult.rows[0]?.bytes ?? 0);
  if (extraBytes > 0)
    assertWorkspaceStorageCapacity(
      await readWorkspaceStorageUsage(client, workspaceId),
      extraBytes,
    );
  const targetFolder = options.folderId
    ? ((
        await client.query<{ id: string }>(
          `SELECT id FROM asset_library_folders WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL`,
          [workspaceId, options.folderId],
        )
      ).rows[0]?.id ?? null)
    : null;
  for (const row of candidates.rows) {
    await client.query(
      `INSERT INTO asset_library_items (workspace_id,asset_id,name,folder_id)
      VALUES ($1,$2,$3,$4) ON CONFLICT (workspace_id,asset_id) DO NOTHING`,
      [
        workspaceId,
        row.id,
        Array.from(row.original_file_name?.trim() || "图片")
          .slice(0, 255)
          .join(""),
        targetFolder,
      ],
    );
  }
}

export async function validateThumbnailParent(
  client: DbClient,
  workspaceId: string,
  parentId: string,
) {
  const result = await client.query(
    `SELECT a.id FROM assets a
    WHERE a.workspace_id=$1 AND a.id=$2 AND a.status='completed' AND a.deleted_at IS NULL
      AND a.mime_type LIKE 'image/%' AND a.library_purpose IN ('image','mask','legacy')
      AND NOT EXISTS (SELECT 1 FROM asset_derivatives d WHERE d.workspace_id=a.workspace_id AND d.child_asset_id=a.id)`,
    [workspaceId, parentId],
  );
  if (!result.rows.length)
    throw new AuthServiceError({
      statusCode: 404,
      apiCode: "RESOURCE_NOT_FOUND",
      message: "Thumbnail parent is unavailable",
    });
}

export async function associateCompletedThumbnail(
  client: DbClient,
  workspaceId: string,
  childId: string,
  parentId: string,
) {
  await validateThumbnailParent(client, workspaceId, parentId);
  const result = await client.query(
    `SELECT id FROM assets WHERE workspace_id=$1 AND id=$2 AND status='completed'
    AND deleted_at IS NULL AND library_purpose='thumbnail' AND mime_type LIKE 'image/%'`,
    [workspaceId, childId],
  );
  if (!result.rows.length || parentId === childId)
    throw new AuthServiceError({
      statusCode: 409,
      apiCode: "ASSET_NOT_READY",
      message: "Thumbnail is unavailable",
    });
  // Keep the first completed thumbnail; retries never replace a newer association.
  await client.query(
    `INSERT INTO asset_derivatives (workspace_id,parent_asset_id,child_asset_id)
    VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
    [workspaceId, parentId, childId],
  );
}
