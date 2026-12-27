import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import pg from "pg";
import { loadDotEnv } from "../../dist/env/loadDotEnv.js";
import { isolateCurrentSchemaSql } from "../../dist/db/schemaBaseline.js";
import { createPostgresAssetLibraryService } from "../../dist/modules/assets/libraryService.js";
import { createPostgresWorkspaceUsageService } from "../../dist/modules/workspaces/usage.js";

loadDotEnv();
const code = (expected: string) => (error: unknown) =>
  (error as { apiCode: string }).apiCode === expected;
test(
  "personal library management uses isolated, atomic and retry-safe transactions",
  { skip: !process.env.DATABASE_URL },
  async (t) => {
    const schema = `library_api_${randomUUID().replaceAll("-", "")}`;
    const control = new pg.Client({
      connectionString: process.env.DATABASE_URL,
    });
    let pool: pg.Pool | undefined;
    try {
      await control.connect();
      await control.query(`CREATE SCHEMA "${schema}"`);
      const db = (pool = new pg.Pool({
        connectionString: process.env.DATABASE_URL,
        max: 6,
        options: `-c search_path=${schema},public`,
      }));
      for (const file of (
        await readdir(join(process.cwd(), "server/db/migrations"))
      )
        .filter((f) => f.endsWith(".sql"))
        .sort()) {
        await db.query(
          isolateCurrentSchemaSql(
            await readFile(
              join(process.cwd(), "server/db/migrations", file),
              "utf8",
            ),
            schema,
          ),
        );
      }
      const actor = { workspaceId: randomUUID(), userId: "library-api-a" };
      const other = { workspaceId: randomUUID(), userId: "library-api-b" };
      for (const account of [actor, other]) {
        await db.query(
          `INSERT INTO "user"(id,name,email,username,display_username) VALUES ($1,$1,$2,$3,$3)`,
          [
            account.userId,
            `${account.userId}@example.invalid`,
            account.userId.replaceAll("-", "_"),
          ],
        );
        await db.query(
          `INSERT INTO workspaces(id,name,owner_user_id) VALUES ($1,'Library API',$2)`,
          [account.workspaceId, account.userId],
        );
        await db.query(
          `INSERT INTO workspace_members(workspace_id,user_id,role) VALUES ($1,$2,'owner')`,
          [account.workspaceId, account.userId],
        );
      }
      const device1 = createPostgresAssetLibraryService(db),
        device2 = createPostgresAssetLibraryService(db);
      async function add(name = "image.png", account = actor) {
        const assetId = randomUUID();
        await db.query(
          `INSERT INTO assets(id,workspace_id,created_by_user_id,object_key,original_file_name,mime_type,byte_size,asset_kind,status,library_purpose,width,height) VALUES ($1,$2,$3,$4,$5,'image/png',10,'upload','completed','image',100,80)`,
          [
            assetId,
            account.workspaceId,
            account.userId,
            `workspaces/${account.workspaceId}/library/${assetId}.png`,
            name,
          ],
        );
        const row = (
          await db.query<{ id: string }>(
            `INSERT INTO asset_library_items(workspace_id,asset_id,name) VALUES ($1,$2,$3) RETURNING id`,
            [account.workspaceId, assetId, name],
          )
        ).rows[0]!;
        return { id: row.id, assetId };
      }
      const a = await add("100%_真实.png"),
        b = await add("other.png"),
        foreign = await add("private.png", other);
      await t.test(
        "two devices observe folders and organization without tenant leakage",
        async () => {
          const input = { name: "人物", idempotencyKey: randomUUID() };
          const [first, retry] = await Promise.all([
            device1.createFolder(input, actor),
            device2.createFolder(input, actor),
          ]);
          assert.equal(first.folder.id, retry.folder.id);
          const folderId = first.folder.id;
          await device1.renameFolder(folderId, { name: "Characters" }, actor);
          assert.equal(
            (await device2.createFolder(input, actor)).folder.name,
            "Characters",
          );
          await assert.rejects(
            device1.createFolder({ ...input, name: "different" }, actor),
            code("ASSET_LIBRARY_IDEMPOTENCY_CONFLICT"),
          );
          await assert.rejects(
            device1.createFolder(
              { name: "characters", idempotencyKey: randomUUID() },
              actor,
            ),
            code("ASSET_LIBRARY_FOLDER_NAME_UNAVAILABLE"),
          );
          const ownOther = await device2.createFolder(
            { name: "Characters", idempotencyKey: input.idempotencyKey },
            other,
          );
          assert.notEqual(ownOther.folder.id, folderId);
          await assert.rejects(
            device1.updateItem(a.id, { folderId: ownOther.folder.id }, actor),
            code("RESOURCE_NOT_FOUND"),
          );
          await device1.updateItem(
            a.id,
            { folderId, favorite: true, name: "库内名称.png" },
            actor,
          );
          const list = await device2.listItems(
            { folderId, favorite: true },
            actor,
          );
          assert.equal(list.items[0]?.name, "库内名称.png");
          assert.equal(list.items[0]?.width, 100);
          assert.equal("objectKey" in list.items[0]!, false);
          assert.equal((await device1.listFolders(other)).folders.length, 1);
          await assert.rejects(
            device1.renameFolder(folderId, { name: "hack" }, other),
            code("RESOURCE_NOT_FOUND"),
          );
          await assert.rejects(
            device1.listItems({}, { ...actor, workspaceId: other.workspaceId }),
            code("RESOURCE_NOT_FOUND"),
          );
          await device1.batch({ ids: [a.id], action: "trash" }, actor);
          await device2.deleteFolder(folderId, actor);
          await device1.deleteFolder(folderId, actor);
          await device2.batch({ ids: [a.id], action: "restore" }, actor);
          const restored = (await device1.listItems({ search: "库内" }, actor))
            .items[0]!;
          assert.equal(restored.folderId, null);
          assert.equal(restored.favorite, true);
          await assert.rejects(
            device1.createFolder(input, actor),
            code("ASSET_LIBRARY_STATE_INVALID"),
          );
          await device1.createFolder(
            { name: "Characters", idempotencyKey: randomUUID() },
            actor,
          );
        },
      );
      await t.test(
        "batch authorization and state errors roll back all changes; explicit values are retry safe",
        async () => {
          await assert.rejects(
            device1.batch(
              { ids: [b.id, foreign.id], action: "favorite", favorite: true },
              actor,
            ),
            code("RESOURCE_NOT_FOUND"),
          );
          assert.equal(
            (await device1.listItems({ search: "other" }, actor)).items[0]
              ?.favorite,
            false,
          );
          await assert.rejects(
            device1.batch(
              { ids: [b.id, randomUUID()], action: "trash" },
              actor,
            ),
            code("RESOURCE_NOT_FOUND"),
          );
          for (let attempt = 0; attempt < 2; attempt++)
            await device1.batch(
              { ids: [b.id, b.id], action: "favorite", favorite: true },
              actor,
            );
          assert.equal(
            (await device2.listItems({ search: "other" }, actor)).items[0]
              ?.favorite,
            true,
          );
          const trash = await device1.batch(
            { ids: [b.id], action: "trash" },
            actor,
          );
          const retry = await device2.batch(
            { ids: [b.id], action: "trash" },
            actor,
          );
          assert.equal(
            trash.items[0]?.trashExpiresAt,
            retry.items[0]?.trashExpiresAt,
          );
          assert.equal(
            Date.parse(trash.items[0]!.trashExpiresAt!) -
              Date.parse(trash.items[0]!.trashedAt!),
            30 * 86400000,
          );
          await assert.rejects(
            device1.batch(
              { ids: [a.id, b.id], action: "favorite", favorite: false },
              actor,
            ),
            code("ASSET_LIBRARY_STATE_INVALID"),
          );
          assert.equal(
            (await device1.listItems({ search: "库内" }, actor)).items[0]
              ?.favorite,
            true,
          );
          await device2.batch({ ids: [b.id], action: "restore" }, actor);
          await device1.batch({ ids: [b.id], action: "restore" }, actor);
          await assert.rejects(
            device1.batch(
              { ids: Array.from({ length: 101 }, () => b.id), action: "trash" },
              actor,
            ),
            code("VALIDATION_FAILED"),
          );
        },
      );
      await t.test(
        "expired trash is hidden and cannot be restored even before maintenance",
        async () => {
          const old = await add("expired.png");
          await db.query(
            `UPDATE asset_library_items SET state='trash',trashed_at=clock_timestamp()-interval '720 hours',trash_expires_at=clock_timestamp()-interval '720 hours'+interval '720 hours' WHERE false`,
          );
          // One timestamp expression keeps the exact 720-hour constraint and tests the cutoff.
          await db.query(
            `WITH moment AS (SELECT now()-interval '720 hours' AS at) UPDATE asset_library_items SET state='trash',trashed_at=moment.at,trash_expires_at=moment.at+interval '720 hours' FROM moment WHERE id=$1`,
            [old.id],
          );
          assert.equal(
            (
              await device1.listItems(
                { state: "trash", search: "expired" },
                actor,
              )
            ).items.length,
            0,
          );
          await assert.rejects(
            device1.batch({ ids: [old.id], action: "restore" }, actor),
            code("ASSET_LIBRARY_STATE_INVALID"),
          );
          await assert.rejects(
            device1.batch({ ids: [old.id], action: "trash" }, actor),
            code("ASSET_LIBRARY_STATE_INVALID"),
          );
          assert.equal(
            (
              await db.query(
                `SELECT state FROM asset_library_items WHERE id=$1`,
                [old.id],
              )
            ).rows[0].state,
            "trash",
          );
        },
      );
      await t.test(
        "GC winning the asset lock is revalidated before restore",
        async () => {
          const target = await add("gc-race.png");
          await device1.batch({ ids: [target.id], action: "trash" }, actor);
          const gc = await db.connect();
          let pending: Promise<unknown> | undefined;
          try {
            await gc.query("BEGIN");
            await gc.query(`SELECT id FROM assets WHERE id=$1 FOR UPDATE`, [
              target.assetId,
            ]);
            pending = device2.batch(
              { ids: [target.id], action: "restore" },
              actor,
            );
            // Wait until the restoring transaction is blocked on the asset, not a timing guess.
            for (let attempt = 0; attempt < 100; attempt++) {
              const wait = (
                await db.query(
                  `SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT id FROM assets WHERE workspace_id=%'`,
                )
              ).rowCount;
              if (wait) break;
              if (attempt === 99)
                assert.fail(
                  "restore did not acquire locks in the expected order",
                );
              await new Promise((resolve) => setTimeout(resolve, 10));
            }
            await gc.query(
              `UPDATE assets SET status='deleted',deleted_at=clock_timestamp() WHERE id=$1`,
              [target.assetId],
            );
            await gc.query("COMMIT");
            await assert.rejects(pending, code("ASSET_LIBRARY_STATE_INVALID"));
            pending = undefined;
          } finally {
            await gc.query("ROLLBACK");
            gc.release();
            await pending?.catch(() => undefined);
          }
        },
      );
      await t.test(
        "cursor pagination retains microseconds, bounds filters and escapes search metacharacters",
        async () => {
          for (let n = 0; n < 5; n++) await add(`page-${n}.png`);
          await db.query(
            `UPDATE asset_library_items SET collected_at='2026-01-01T00:00:00.123001Z'::timestamptz+(right(name,5)::int * interval '1 microsecond') WHERE false`,
          );
          const pageIds = (
            await db.query<{ id: string }>(
              `SELECT id FROM asset_library_items WHERE workspace_id=$1 AND name LIKE 'page-%'`,
              [actor.workspaceId],
            )
          ).rows.map((r) => r.id);
          for (const [index, id] of pageIds.entries())
            await db.query(
              `UPDATE asset_library_items SET collected_at='2026-01-01T00:00:00.123001Z'::timestamptz+($2::int * interval '1 microsecond') WHERE id=$1`,
              [id, index],
            );
          const all: string[] = [];
          let cursor: string | undefined;
          do {
            const page = await device1.listItems(
              { search: "page-", limit: 2, ...(cursor ? { cursor } : {}) },
              actor,
            );
            all.push(...page.items.map((i) => i.id));
            cursor = page.nextCursor ?? undefined;
          } while (cursor);
          assert.equal(new Set(all).size, 5);
          assert.equal(all.length, 5);
          const first = await device1.listItems(
            { search: "page-", limit: 2 },
            actor,
          );
          const forged = JSON.parse(
            Buffer.from(first.nextCursor!, "base64url").toString("utf8"),
          ) as { time: string };
          forged.time = "2026-02-31T00:00:00.123001Z";
          await assert.rejects(
            device1.listItems(
              {
                search: "page-",
                cursor: Buffer.from(JSON.stringify(forged)).toString(
                  "base64url",
                ),
              },
              actor,
            ),
            code("VALIDATION_FAILED"),
          );
          await assert.rejects(
            device1.listItems({ search: "\u0000" }, actor),
            code("VALIDATION_FAILED"),
          );
          await assert.rejects(
            device1.listItems(
              { cursor: first.nextCursor!, search: "other" },
              actor,
            ),
            code("VALIDATION_FAILED"),
          );
          await assert.rejects(
            device1.listItems(
              { cursor: first.nextCursor!, search: "page-" },
              other,
            ),
            code("VALIDATION_FAILED"),
          );
          await assert.rejects(
            device1.listItems({ cursor: "bad" }, actor),
            code("VALIDATION_FAILED"),
          );
          await assert.rejects(
            device1.listItems({ limit: 101 }, actor),
            code("VALIDATION_FAILED"),
          );
          await device1.updateItem(a.id, { name: "100%_真实.png" }, actor);
          assert.equal(
            (await device1.listItems({ search: "%_" }, actor)).items.length,
            1,
          );
          assert.equal(
            (await device1.listItems({ folderId: null }, actor)).items.every(
              (i) => i.folderId === null,
            ),
            true,
          );
          assert.equal((await device1.listItems({}, other)).items.length, 1);
        },
      );
      await t.test(
        "thousand-image paging is bounded and unassigned storage counts physical originals and thumbnails once",
        async () => {
          await db.query(
            `WITH inserted AS (
        INSERT INTO assets(workspace_id,created_by_user_id,object_key,original_file_name,mime_type,byte_size,asset_kind,status,library_purpose)
        SELECT $1::uuid,$2,'workspaces/'||$1::uuid::text||'/bulk/'||gen_random_uuid()||'.png','bulk.png','image/png',1,'upload','completed','image' FROM generate_series(1,1001) RETURNING id
      ) INSERT INTO asset_library_items(workspace_id,asset_id,name) SELECT $1,id,'bulk.png' FROM inserted`,
            [actor.workspaceId, actor.userId],
          );
          let next: string | undefined,
            count = 0;
          do {
            const page = await device2.listItems(
              { search: "bulk", ...(next ? { cursor: next } : {}) },
              actor,
            );
            assert(page.items.length <= 60);
            count += page.items.length;
            next = page.nextCursor ?? undefined;
          } while (next);
          assert.equal(count, 1001);
          const thumb = await add("thumbnail.png");
          await db.query(`DELETE FROM asset_library_items WHERE id=$1`, [
            thumb.id,
          ]);
          await db.query(
            `UPDATE assets SET library_purpose='thumbnail',asset_kind='thumbnail' WHERE id=$1`,
            [thumb.assetId],
          );
          await db.query(
            `INSERT INTO asset_derivatives(workspace_id,parent_asset_id,child_asset_id) VALUES ($1,$2,$3)`,
            [actor.workspaceId, a.assetId, thumb.assetId],
          );
          assert.equal(
            (await device2.listItems({ search: "真实" }, actor)).items[0]
              ?.thumbnailAssetId,
            thumb.assetId,
          );
          const usage =
            await createPostgresWorkspaceUsageService(db).getCurrentUsage(
              actor,
            );
          assert.equal(usage.storage.usedBytes, usage.unassigned?.usedBytes);
          assert.equal(usage.projects.length, 0);
          assert.equal(
            (
              await createPostgresWorkspaceUsageService(db).getCurrentUsage(
                other,
              )
            ).storage.usedBytes,
            10,
          );
        },
      );
      await t.test(
        "roles and personal workspace boundaries remain authoritative",
        async () => {
          await db.query(
            `UPDATE workspace_members SET role='viewer' WHERE workspace_id=$1`,
            [actor.workspaceId],
          );
          await assert.rejects(
            device1.updateItem(a.id, { name: "blocked" }, actor),
            code("ACCESS_DENIED"),
          );
          await db.query(
            `UPDATE workspace_members SET role='owner' WHERE workspace_id=$1`,
            [actor.workspaceId],
          );
          await db.query(`UPDATE workspaces SET type='team' WHERE id=$1`, [
            actor.workspaceId,
          ]);
          await assert.rejects(
            device1.listItems({}, actor),
            code("ACCESS_DENIED"),
          );
        },
      );
    } finally {
      await pool?.end();
      if (control.readyForQuery) {
        await control.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await control.query(`DROP SCHEMA IF EXISTS "${schema}_admin" CASCADE`);
      }
      await control.end();
    }
  },
);
