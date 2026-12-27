import { createHash } from "node:crypto";
import {
  ASSET_LIBRARY_PAGE_SIZE,
  ASSET_LIBRARY_MAX_BATCH,
  ASSET_LIBRARY_FOLDER_NAME_MAX,
  ASSET_LIBRARY_ITEM_NAME_MAX,
  type ApiErrorCode,
  type AssetLibraryItem,
  type AssetLibraryItemsResponse,
  type AssetLibraryListQuery,
  type UpdateAssetLibraryItemRequest,
  type AssetLibraryBatchRequest,
  type AssetLibraryFolder,
  type CreateAssetLibraryFolderRequest,
} from "@ai-canvas-cloud/contracts";
import {
  withTransaction,
  type DbPool,
  type DbClient,
} from "../../db/postgres.js";
import { AuthServiceError } from "../auth/service.js";
import type { ProjectActor } from "../projects/service.js";
import { createWorkspaceAuthorizationService } from "../workspaces/authorization.js";
import { lockWorkspaceStorageQuota } from "../workspaces/usage.js";
import { lockLibraryAssets } from "./libraryEnrollment.js";

export interface AssetLibraryService {
  listItems(
    query: AssetLibraryListQuery,
    actor: ProjectActor,
  ): Promise<AssetLibraryItemsResponse>;
  updateItem(
    id: string,
    input: UpdateAssetLibraryItemRequest,
    actor: ProjectActor,
  ): Promise<{ item: AssetLibraryItem }>;
  batch(
    input: AssetLibraryBatchRequest,
    actor: ProjectActor,
  ): Promise<{ items: AssetLibraryItem[] }>;
  listFolders(actor: ProjectActor): Promise<{ folders: AssetLibraryFolder[] }>;
  createFolder(
    input: CreateAssetLibraryFolderRequest,
    actor: ProjectActor,
  ): Promise<{ folder: AssetLibraryFolder }>;
  renameFolder(
    id: string,
    input: { name: string },
    actor: ProjectActor,
  ): Promise<{ folder: AssetLibraryFolder }>;
  deleteFolder(id: string, actor: ProjectActor): Promise<{ ok: true }>;
}
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function fail(
  statusCode: number,
  apiCode: ApiErrorCode,
  message: string,
): never {
  throw new AuthServiceError({ statusCode, apiCode, message });
}
function invalid(message: string): never {
  return fail(400, "VALIDATION_FAILED", message);
}
function uuid(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value))
    invalid("A valid UUID is required");
  return value.toLowerCase();
}
function hasControlCharacters(value: string) {
  return Array.from(value).some(
    (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
  );
}
function name(value: unknown, max: number): string {
  if (typeof value !== "string") invalid("Name is required");
  const result = value.trim();
  if (
    !result ||
    Array.from(result).length > max ||
    hasControlCharacters(result)
  )
    invalid("Invalid name");
  return result;
}
function object(value: unknown, keys: string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    invalid("Invalid request fields");
}
function stateInvalid(): never {
  return fail(
    409,
    "ASSET_LIBRARY_STATE_INVALID",
    "Library item or folder is no longer available for this operation",
  );
}
function missing(): never {
  return fail(404, "RESOURCE_NOT_FOUND", "Library resource not found");
}
function iso(value: Date | string) {
  return new Date(value).toISOString();
}
interface ItemRow {
  id: string;
  asset_id: string;
  thumbnail_asset_id: string | null;
  name: string;
  folder_id: string | null;
  favorite: boolean;
  state: "active" | "trash" | "expired";
  collected_at: Date;
  cursor_time: string;
  updated_at: Date;
  trashed_at: Date | null;
  trash_expires_at: Date | null;
  restorable: boolean;
  mime_type: string;
  byte_size: string;
  width: number | null;
  height: number | null;
  asset_kind: AssetLibraryItem["source"];
  asset_status: string;
  asset_deleted_at: Date | null;
}
const itemSelect = `SELECT i.*, to_char(i.collected_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time,
  (i.state='active' OR (i.state='trash' AND i.trash_expires_at>clock_timestamp())) AS restorable,
  a.mime_type,a.byte_size,a.width,a.height,a.asset_kind,a.status AS asset_status,a.deleted_at AS asset_deleted_at,
  (SELECT d.child_asset_id FROM asset_derivatives d JOIN assets child ON child.id=d.child_asset_id AND child.workspace_id=d.workspace_id
    WHERE d.workspace_id=i.workspace_id AND d.parent_asset_id=i.asset_id AND child.status='completed' AND child.deleted_at IS NULL) AS thumbnail_asset_id
  FROM asset_library_items i JOIN assets a ON a.workspace_id=i.workspace_id AND a.id=i.asset_id`;
function item(row: ItemRow): AssetLibraryItem {
  return {
    id: row.id,
    assetId: row.asset_id,
    thumbnailAssetId: row.thumbnail_asset_id,
    name: row.name,
    folderId: row.folder_id,
    favorite: row.favorite,
    state: row.state === "active" ? "active" : "trash",
    collectedAt: iso(row.collected_at),
    updatedAt: iso(row.updated_at),
    trashedAt: row.trashed_at ? iso(row.trashed_at) : null,
    trashExpiresAt: row.trash_expires_at ? iso(row.trash_expires_at) : null,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    width: row.width,
    height: row.height,
    source: row.asset_kind,
  };
}
interface FolderRow {
  id: string;
  name: string;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
  creation_name: string | null;
}
function folder(row: FolderRow): AssetLibraryFolder {
  return {
    id: row.id,
    name: row.name,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export function createPostgresAssetLibraryService(
  pool: DbPool,
): AssetLibraryService {
  const authorization = createWorkspaceAuthorizationService(pool);
  async function authorize(actor: ProjectActor, write = false) {
    const access = await authorization.requireWorkspaceAccess({
      ...actor,
      allowedRoles: write ? ["owner", "admin", "editor"] : undefined,
    });
    if (access.workspace.type !== "personal")
      fail(
        403,
        "ACCESS_DENIED",
        "Personal asset library requires a personal workspace",
      );
  }
  async function mutate<T>(
    actor: ProjectActor,
    action: (client: DbClient) => Promise<T>,
  ) {
    await authorize(actor, true);
    return withTransaction(pool, async (client) => {
      await lockWorkspaceStorageQuota(client, actor.workspaceId);
      // Recheck membership/status after obtaining the workspace lock.
      const access = await createWorkspaceAuthorizationService(
        client,
      ).requireWorkspaceAccess({
        ...actor,
        allowedRoles: ["owner", "admin", "editor"],
      });
      if (access.workspace.type !== "personal")
        fail(403, "ACCESS_DENIED", "Personal workspace required");
      return action(client);
    });
  }
  async function requireFolder(
    client: DbClient,
    workspaceId: string,
    id: string | null,
  ) {
    if (id === null) return;
    const result = await client.query(
      `SELECT id FROM asset_library_folders WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL`,
      [workspaceId, id],
    );
    if (!result.rowCount) missing();
  }
  async function lockedItems(
    client: DbClient,
    workspaceId: string,
    ids: string[],
  ) {
    const refs = await client.query<{ asset_id: string }>(
      `SELECT asset_id FROM asset_library_items WHERE workspace_id=$1 AND id=ANY($2::uuid[])`,
      [workspaceId, ids],
    );
    if (refs.rowCount !== ids.length) missing();
    await lockLibraryAssets(
      client,
      workspaceId,
      refs.rows.map((r) => r.asset_id),
    );
    const result = await client.query<ItemRow>(
      `${itemSelect} WHERE i.workspace_id=$1 AND i.id=ANY($2::uuid[]) ORDER BY i.asset_id FOR UPDATE OF i`,
      [workspaceId, ids],
    );
    if (result.rowCount !== ids.length) missing();
    for (const row of result.rows) {
      if (
        !row.restorable ||
        row.asset_status !== "completed" ||
        row.asset_deleted_at
      )
        stateInvalid();
    }
    return result.rows;
  }
  async function readItems(
    client: DbClient,
    workspaceId: string,
    ids: string[],
  ) {
    return (
      await client.query<ItemRow>(
        `${itemSelect} WHERE i.workspace_id=$1 AND i.id=ANY($2::uuid[]) ORDER BY i.collected_at DESC,i.id DESC`,
        [workspaceId, ids],
      )
    ).rows.map(item);
  }
  async function uniqueFolder<T>(operation: () => Promise<T>) {
    try {
      return await operation();
    } catch (error) {
      if (
        (error as { code?: string; constraint?: string }).code === "23505" &&
        (error as { constraint?: string }).constraint ===
          "asset_library_folder_active_name_unique"
      )
        fail(
          409,
          "ASSET_LIBRARY_FOLDER_NAME_UNAVAILABLE",
          "Folder name is already in use",
        );
      throw error;
    }
  }
  return {
    async listItems(query, actor) {
      await authorize(actor);
      object(query, [
        "cursor",
        "limit",
        "search",
        "folderId",
        "favorite",
        "state",
      ]);
      const limit = query.limit ?? ASSET_LIBRARY_PAGE_SIZE;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100)
        invalid("limit must be between 1 and 100");
      if (
        query.search !== undefined &&
        (typeof query.search !== "string" ||
          Array.from(query.search).length > 255 ||
          hasControlCharacters(query.search))
      )
        invalid("Invalid search");
      const search = query.search?.trim() ?? "";
      const folderId =
        query.folderId === undefined || query.folderId === null
          ? query.folderId
          : uuid(query.folderId);
      if (query.favorite !== undefined && typeof query.favorite !== "boolean")
        invalid("Invalid favorite filter");
      const state = query.state ?? "active";
      if (state !== "active" && state !== "trash")
        invalid("Invalid state filter");
      const scope = createHash("sha256")
        .update(
          JSON.stringify([
            actor.workspaceId,
            search,
            folderId ?? (folderId === null ? null : "all"),
            query.favorite ?? null,
            state,
          ]),
        )
        .digest("hex");
      const params: unknown[] = [actor.workspaceId, state];
      const conditions = [
        "i.workspace_id=$1",
        "i.state=$2",
        "a.status='completed'",
        "a.deleted_at IS NULL",
        "(i.state='active' OR i.trash_expires_at>clock_timestamp())",
      ];
      if (search) {
        params.push(`%${search.replace(/[\\%_]/g, "\\$&")}%`);
        conditions.push(`i.name ILIKE $${params.length} ESCAPE '\\'`);
      }
      if (folderId === null) conditions.push("i.folder_id IS NULL");
      else if (folderId !== undefined) {
        params.push(folderId);
        conditions.push(`i.folder_id=$${params.length}`);
      }
      if (query.favorite !== undefined) {
        params.push(query.favorite);
        conditions.push(`i.favorite=$${params.length}`);
      }
      if (query.cursor !== undefined) {
        let cursor: { v: number; scope: string; time: string; id: string };
        try {
          if (
            typeof query.cursor !== "string" ||
            query.cursor.length > 1024 ||
            !/^[\w-]+$/.test(query.cursor)
          )
            throw new Error();
          cursor = JSON.parse(
            Buffer.from(query.cursor, "base64url").toString("utf8"),
          ) as typeof cursor;
          if (
            cursor.v !== 1 ||
            cursor.scope !== scope ||
            !UUID.test(cursor.id) ||
            !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(cursor.time) ||
            !Number.isFinite(Date.parse(cursor.time)) ||
            cursor.time.startsWith("0000-") ||
            new Date(cursor.time).toISOString().slice(0, 23) !==
              cursor.time.slice(0, 23)
          )
            throw new Error();
        } catch {
          return invalid("Invalid pagination cursor");
        }
        params.push(cursor.time, cursor.id);
        conditions.push(
          `(i.collected_at,i.id)<($${params.length - 1}::timestamptz,$${params.length}::uuid)`,
        );
      }
      params.push(limit + 1);
      const result = await pool.query<ItemRow>(
        `${itemSelect} WHERE ${conditions.join(" AND ")} ORDER BY i.collected_at DESC,i.id DESC LIMIT $${params.length}`,
        params,
      );
      const page = result.rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: page.map(item),
        nextCursor:
          result.rows.length > limit && last
            ? Buffer.from(
                JSON.stringify({
                  v: 1,
                  scope,
                  time: last.cursor_time,
                  id: last.id,
                }),
              ).toString("base64url")
            : null,
      };
    },
    async updateItem(id, input, actor) {
      id = uuid(id);
      object(input, ["name", "folderId", "favorite"]);
      if (!Object.keys(input).length)
        invalid("At least one change is required");
      const newName =
        input.name === undefined
          ? undefined
          : name(input.name, ASSET_LIBRARY_ITEM_NAME_MAX);
      const folderId =
        input.folderId === undefined || input.folderId === null
          ? input.folderId
          : uuid(input.folderId);
      if (input.favorite !== undefined && typeof input.favorite !== "boolean")
        invalid("favorite must be boolean");
      return mutate(actor, async (client) => {
        const [row] = await lockedItems(client, actor.workspaceId, [id]);
        if (row.state !== "active") stateInvalid();
        if (folderId !== undefined)
          await requireFolder(client, actor.workspaceId, folderId);
        await client.query(
          `UPDATE asset_library_items SET name=$3,folder_id=$4,favorite=$5,updated_at=clock_timestamp() WHERE workspace_id=$1 AND id=$2`,
          [
            actor.workspaceId,
            id,
            newName ?? row.name,
            folderId === undefined ? row.folder_id : folderId,
            input.favorite ?? row.favorite,
          ],
        );
        return { item: (await readItems(client, actor.workspaceId, [id]))[0]! };
      });
    },
    async batch(input, actor) {
      object(input, [
        "ids",
        "action",
        ...(input?.action === "move"
          ? ["folderId"]
          : input?.action === "favorite"
            ? ["favorite"]
            : []),
      ]);
      if (
        !Array.isArray(input.ids) ||
        !input.ids.length ||
        input.ids.length > ASSET_LIBRARY_MAX_BATCH
      )
        invalid("Batch must contain 1 to 100 ids");
      const ids = [...new Set(input.ids.map(uuid))].sort();
      if (!["move", "favorite", "trash", "restore"].includes(input.action))
        invalid("Invalid batch action");
      const folderId =
        input.action === "move"
          ? input.folderId === null
            ? null
            : uuid(input.folderId)
          : null;
      if (input.action === "favorite" && typeof input.favorite !== "boolean")
        invalid("favorite must be boolean");
      return mutate(actor, async (client) => {
        const rows = await lockedItems(client, actor.workspaceId, ids);
        if (
          (input.action === "move" || input.action === "favorite") &&
          rows.some((r) => r.state !== "active")
        )
          stateInvalid();
        if (input.action === "move") {
          await requireFolder(client, actor.workspaceId, folderId);
          await client.query(
            `UPDATE asset_library_items SET folder_id=$3,updated_at=clock_timestamp() WHERE workspace_id=$1 AND id=ANY($2::uuid[])`,
            [actor.workspaceId, ids, folderId],
          );
        } else if (input.action === "favorite") {
          await client.query(
            `UPDATE asset_library_items SET favorite=$3,updated_at=clock_timestamp() WHERE workspace_id=$1 AND id=ANY($2::uuid[])`,
            [actor.workspaceId, ids, input.favorite],
          );
        } else if (input.action === "trash") {
          await client.query(
            `WITH moment AS (SELECT clock_timestamp() AS at) UPDATE asset_library_items SET state='trash',trashed_at=moment.at,trash_expires_at=moment.at+interval '720 hours',updated_at=moment.at FROM moment WHERE workspace_id=$1 AND id=ANY($2::uuid[]) AND state='active'`,
            [actor.workspaceId, ids],
          );
        } else {
          // lockedItems rejects expiration and GC deletion after acquiring all asset locks.
          const restored = await client.query(
            `WITH moment AS (SELECT clock_timestamp() AS at) UPDATE asset_library_items SET state='active',trashed_at=NULL,trash_expires_at=NULL,updated_at=moment.at FROM moment WHERE workspace_id=$1 AND id=ANY($2::uuid[]) AND state='trash' AND trash_expires_at>moment.at`,
            [actor.workspaceId, ids],
          );
          if (
            restored.rowCount !==
            rows.filter((row) => row.state === "trash").length
          )
            stateInvalid();
        }
        return { items: await readItems(client, actor.workspaceId, ids) };
      });
    },
    async listFolders(actor) {
      await authorize(actor);
      return {
        folders: (
          await pool.query<FolderRow>(
            `SELECT * FROM asset_library_folders WHERE workspace_id=$1 AND deleted_at IS NULL ORDER BY lower(name),id`,
            [actor.workspaceId],
          )
        ).rows.map(folder),
      };
    },
    async createFolder(input, actor) {
      object(input, ["name", "idempotencyKey"]);
      const newName = name(input.name, ASSET_LIBRARY_FOLDER_NAME_MAX),
        key = uuid(input.idempotencyKey);
      return uniqueFolder(() =>
        mutate(actor, async (client) => {
          const existing = (
            await client.query<FolderRow>(
              `SELECT * FROM asset_library_folders WHERE workspace_id=$1 AND creation_key=$2`,
              [actor.workspaceId, key],
            )
          ).rows[0];
          if (existing) {
            if (existing.creation_name !== newName)
              fail(
                409,
                "ASSET_LIBRARY_IDEMPOTENCY_CONFLICT",
                "Creation key was used with different data",
              );
            if (existing.deleted_at) stateInvalid();
            return { folder: folder(existing) };
          }
          const row = (
            await client.query<FolderRow>(
              `INSERT INTO asset_library_folders(workspace_id,name,creation_key,creation_name) VALUES ($1,$2,$3,$2) RETURNING *`,
              [actor.workspaceId, newName, key],
            )
          ).rows[0]!;
          return { folder: folder(row) };
        }),
      );
    },
    async renameFolder(id, input, actor) {
      id = uuid(id);
      object(input, ["name"]);
      const newName = name(input.name, ASSET_LIBRARY_FOLDER_NAME_MAX);
      return uniqueFolder(() =>
        mutate(actor, async (client) => {
          const row = (
            await client.query<FolderRow>(
              `UPDATE asset_library_folders SET name=$3,updated_at=clock_timestamp() WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING *`,
              [actor.workspaceId, id, newName],
            )
          ).rows[0];
          if (!row) missing();
          return { folder: folder(row) };
        }),
      );
    },
    async deleteFolder(id, actor) {
      id = uuid(id);
      return mutate(actor, async (client) => {
        const row = (
          await client.query(
            `SELECT id FROM asset_library_folders WHERE workspace_id=$1 AND id=$2`,
            [actor.workspaceId, id],
          )
        ).rows[0];
        if (!row) missing();
        await client.query(
          `UPDATE asset_library_items SET folder_id=NULL,updated_at=clock_timestamp() WHERE workspace_id=$1 AND folder_id=$2`,
          [actor.workspaceId, id],
        );
        await client.query(
          `UPDATE asset_library_folders SET deleted_at=COALESCE(deleted_at,clock_timestamp()) WHERE workspace_id=$1 AND id=$2`,
          [actor.workspaceId, id],
        );
        return { ok: true };
      });
    },
  };
}
export function createUnavailableAssetLibraryService(): AssetLibraryService {
  const unavailable = async (): Promise<never> =>
    fail(503, "SERVICE_UNAVAILABLE", "Asset library service is not configured");
  return {
    listItems: unavailable,
    updateItem: unavailable,
    batch: unavailable,
    listFolders: unavailable,
    createFolder: unavailable,
    renameFolder: unavailable,
    deleteFolder: unavailable,
  };
}
