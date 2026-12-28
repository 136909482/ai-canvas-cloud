import type { DbPool } from "../../db/postgres.js";
import { withTransaction } from "../../db/postgres.js";
import {
  billableAssetPredicate,
  lockWorkspaceStorageQuota,
} from "../workspaces/usage.js";
import {
  enrollCompletedLibraryImages,
  lockLibraryAssets,
} from "./libraryEnrollment.js";

/** Deliberately conservative: unknown legacy uploads/edits are never guessed from names. */
export async function backfillWorkspaceLibrary(
  pool: DbPool,
  input: {
    workspaceId: string;
    cursor?: string;
    limit?: number;
    apply?: boolean;
  },
) {
  const limit = input.limit ?? 60;
  if (!Number.isInteger(limit) || limit < 1 || limit > 500)
    throw new Error("limit must be between 1 and 500");
  return withTransaction(pool, async (client) => {
    await lockWorkspaceStorageQuota(client, input.workspaceId);
    const result = await client.query<{ id: string; library_purpose: string }>(
      `SELECT a.id::text,a.library_purpose FROM assets a
      JOIN workspaces w ON w.id=a.workspace_id AND w.type='personal'
      WHERE a.workspace_id=$1 AND ($2::uuid IS NULL OR a.id>$2::uuid)
        AND a.status='completed' AND a.deleted_at IS NULL AND a.quota_released_at IS NULL
        AND a.mime_type LIKE 'image/%' AND ${billableAssetPredicate("a")}
        AND (a.library_purpose='image' OR (a.library_purpose='legacy' AND EXISTS (
          SELECT 1 FROM official_generation_tasks t WHERE t.workspace_id=a.workspace_id
            AND t.result_asset_id=a.id AND t.status='succeeded'
        )))
        AND NOT EXISTS (SELECT 1 FROM asset_uploads u
          WHERE u.workspace_id=a.workspace_id AND u.asset_id=a.id AND u.defer_library_enrollment)
        AND NOT EXISTS (SELECT 1 FROM asset_library_items i WHERE i.workspace_id=a.workspace_id AND i.asset_id=a.id)
      ORDER BY a.id LIMIT $3`,
      [input.workspaceId, input.cursor ?? null, limit + 1],
    );
    const rows = result.rows.slice(0, limit);
    if (input.apply && rows.length) {
      const ids = rows.map((row) => row.id);
      await lockLibraryAssets(client, input.workspaceId, ids);
      await client.query(
        `UPDATE assets SET library_purpose='image' WHERE workspace_id=$1 AND id=ANY($2::uuid[])
        AND library_purpose='legacy' AND status='completed' AND deleted_at IS NULL AND quota_released_at IS NULL`,
        [input.workspaceId, ids],
      );
      await enrollCompletedLibraryImages(client, input.workspaceId, ids);
    }
    return {
      mode: input.apply ? "apply" : "preview",
      candidates: rows.length,
      nextCursor: result.rows.length > limit ? rows.at(-1)!.id : null,
    };
  });
}
