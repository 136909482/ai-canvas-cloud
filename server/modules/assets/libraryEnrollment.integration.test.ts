import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import pg from "pg";
import type { AssetPurpose, AssetKind } from "@ai-canvas-cloud/contracts";
import { loadDotEnv } from "../../dist/env/loadDotEnv.js";
import { isolateCurrentSchemaSql } from "../../dist/db/schemaBaseline.js";
import {
  createPostgresAssetService,
  type AssetObjectStorage,
} from "../../dist/modules/assets/service.js";
import { backfillWorkspaceLibrary } from "../../dist/modules/assets/libraryBackfill.js";
import { createPostgresProjectService } from "../../dist/modules/projects/postgresProjectService.js";
import { createPostgresProjectGraphService } from "../../dist/modules/project-graph/postgresProjectGraphService.js";
import { createPostgresWorkspaceUsageService } from "../../dist/modules/workspaces/usage.js";
import { persistOfficialGenerationSuccess } from "../../dist/modules/official-generation/worker.js";
import { enrollCompletedLibraryImages } from "../../dist/modules/assets/libraryEnrollment.js";
import { lockWorkspaceStorageQuota } from "../../dist/modules/workspaces/usage.js";
import { createPostgresAssetLibraryService } from "../../dist/modules/assets/libraryService.js";
import { createPostgresAssetMaintenanceService } from "../../dist/modules/assets/postgresAssetMaintenance.js";

loadDotEnv();
test(
  "image enrollment is transactional, tenant scoped, auxiliary-safe and retry-safe across devices",
  { skip: !process.env.DATABASE_URL },
  async (t) => {
    const schema = `enrollment_${randomUUID().replaceAll("-", "")}`;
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
        .filter((file) => file.endsWith(".sql"))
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
      const actor = { workspaceId: randomUUID(), userId: "enrollment-a" };
      const other = { workspaceId: randomUUID(), userId: "enrollment-b" };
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
          `INSERT INTO workspaces(id,name,owner_user_id) VALUES ($1,'Library',$2)`,
          [account.workspaceId, account.userId],
        );
        await db.query(
          `INSERT INTO workspace_members(workspace_id,user_id,role) VALUES ($1,$2,'owner')`,
          [account.workspaceId, account.userId],
        );
      }
      const projects = createPostgresProjectService(db);
      const project = (await projects.createProject({ name: "Source" }, actor))
        .project;
      let uploadSignatures = 0;
      const storage: AssetObjectStorage = {
        async createPresignedUpload({ mimeType }) {
          uploadSignatures++;
          return {
            method: "PUT",
            url: "https://storage.invalid/upload",
            headers: { "content-type": mimeType },
            expiresAt: new Date(Date.now() + 60000).toISOString(),
          };
        },
        async createPresignedDownload() {
          return {
            url: "https://storage.invalid/image",
            expiresAt: new Date(Date.now() + 60000).toISOString(),
          };
        },
        async getObjectMetadata() {
          return { mimeType: "image/png", byteSize: 4 };
        },
        async calculateObjectSha256() {
          return "a".repeat(64);
        },
      };
      const device1 = createPostgresAssetService(db, {
        objectStorage: storage,
      });
      const device2 = createPostgresAssetService(db, {
        objectStorage: storage,
      });
      const count = async (workspaceId = actor.workspaceId) =>
        (
          await db.query(
            `SELECT count(*)::int AS count FROM asset_library_items WHERE workspace_id=$1`,
            [workspaceId],
          )
        ).rows[0].count as number;
      await t.test(
        "deferred panorama uploads are collectible until the graph saves a reference",
        async () => {
          const panoramaProject = (
            await projects.createProject({ name: "Panorama" }, other)
          ).project;
          const before = await count(other.workspaceId);
          const input = {
            projectId: panoramaProject.id,
            originalFileName: "preview-panorama.png",
            mimeType: "image/png",
            byteSize: 4,
            assetKind: "upload" as const,
            purpose: "image" as const,
            deferLibraryEnrollment: true,
            idempotencyKey: randomUUID(),
          };
          const abandoned = await device1.createUpload(input, other);
          await assert.rejects(
            device2.createUpload(
              { ...input, deferLibraryEnrollment: false },
              other,
            ),
            /different metadata/,
          );
          await assert.rejects(
            device2.completeUpload(abandoned.upload.id, actor),
            /not found/,
          );
          const completions = await Promise.all([
            device1.completeUpload(abandoned.upload.id, other),
            device2.completeUpload(abandoned.upload.id, other),
          ]);
          assert(
            completions.every(
              (response) => response.asset.status === "completed",
            ),
          );
          assert.equal(
            (await device2.createUpload(input, other)).directUpload,
            null,
          );
          assert.equal(await count(other.workspaceId), before);
          assert.equal(
            (
              await backfillWorkspaceLibrary(db, {
                workspaceId: other.workspaceId,
              })
            ).candidates,
            0,
          );

          const attached = await device1.createUpload(
            { ...input, idempotencyKey: randomUUID() },
            other,
          );
          await device2.completeUpload(attached.upload.id, other);
          const graph = createPostgresProjectGraphService(db);
          const saved = await graph.applyOperations(
            panoramaProject.id,
            {
              baseVersion: 0,
              clientId: "panorama-device-2",
              batchId: "panorama-upload",
              idempotencyKey: randomUUID(),
              operations: [
                {
                  type: "upsertNode",
                  node: {
                    id: "panorama-regression",
                    nodeType: "panoramaNode",
                    dataSchemaVersion: 1,
                    position: { x: 0, y: 0 },
                    data: {
                      imageAsset: {
                        relativePath: `cloud-assets/${attached.asset.id}`,
                      },
                    },
                  },
                },
              ],
            },
            other,
          );
          assert.equal(saved.version, 1);
          await device1.completeUpload(attached.upload.id, other);
          assert.equal(await count(other.workspaceId), before + 1);

          const gc = createPostgresAssetMaintenanceService(db, {
            ...storage,
            async objectExists() {
              return true;
            },
            async listObjectsPage() {
              return { objects: [], nextStartAfter: null };
            },
            async deleteObject() {
              assert.fail("preflight must not delete objects");
            },
          });
          const batch = await gc.maintainAssetBatch({
            cutoff: new Date(Date.now() + 60_000),
          });
          assert.equal(
            batch.items.find((item) => item.assetId === abandoned.asset.id)
              ?.action,
            "would_delete_asset_object",
          );
          assert.equal(
            batch.items.find((item) => item.assetId === attached.asset.id)
              ?.reason,
            "current_reference",
          );
        },
      );
      const start = (
        purpose?: AssetPurpose,
        kind: AssetKind = "upload",
        parent?: string,
      ) =>
        device1.createUpload(
          {
            projectId: project.id,
            originalFileName: `${purpose ?? "legacy"}.png`,
            mimeType: "image/png",
            byteSize: 4,
            assetKind: kind,
            purpose,
            thumbnailParentAssetId: parent,
            idempotencyKey: randomUUID(),
          },
          actor,
        );
      let originalId = "";
      let thumbnailId = "";
      await t.test(
        "completed preparation retries are read-only, tenant scoped and never sign an overwrite URL",
        async () => {
          const input = {
            originalFileName: "lost-response.png",
            mimeType: "image/png",
            byteSize: 4,
            assetKind: "upload" as const,
            purpose: "image" as const,
            idempotencyKey: randomUUID(),
          };
          const before = await count();
          const first = await device1.createUpload(input, actor);
          assert(first.directUpload);
          const pending = await device2.createUpload(input, actor);
          assert.equal(pending.asset.id, first.asset.id);
          assert(pending.directUpload);
          await device1.completeUpload(first.upload.id, actor);
          // Completed sessions remain reusable after the original upload deadline.
          await db.query(
            `UPDATE asset_uploads SET created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE id=$1`,
            [first.upload.id],
          );
          const signatures = uploadSignatures;
          const retried = await device2.createUpload(input, actor);
          assert.equal(retried.upload.id, first.upload.id);
          assert.equal(retried.asset.id, first.asset.id);
          assert.equal(retried.upload.status, "completed");
          assert.equal(retried.asset.status, "completed");
          assert.equal(retried.directUpload, null);
          assert.equal(uploadSignatures, signatures);
          assert.equal(await count(), before + 1);
          await assert.rejects(
            device2.createUpload(
              { ...input, originalFileName: "different.png" },
              actor,
            ),
            /different metadata/,
          );
          const foreign = await device2.createUpload(input, other);
          assert.notEqual(foreign.asset.id, first.asset.id);
          assert.equal(foreign.upload.status, "pending");
          await assert.rejects(
            device2.completeUpload(first.upload.id, other),
            /not found/,
          );
          for (const state of ["trash", "expired"]) {
            await db.query(
              `UPDATE asset_library_items SET name='用户名称',favorite=true,state=$2,trashed_at=now()-interval '721 hours',trash_expires_at=now()-interval '1 hour' WHERE asset_id=$1`,
              [first.asset.id, state],
            );
            await device2.createUpload(input, actor);
            const row = (
              await db.query(
                `SELECT name,favorite,state FROM asset_library_items WHERE asset_id=$1`,
                [first.asset.id],
              )
            ).rows[0];
            assert.deepEqual(row, { name: "用户名称", favorite: true, state });
          }
          await db.query(
            `UPDATE assets SET status='deleted',deleted_at=now() WHERE id=$1`,
            [first.asset.id],
          );
          const signaturesBeforeDeletedRetry = uploadSignatures;
          await assert.rejects(
            device2.createUpload(input, actor),
            /no longer available/,
          );
          await assert.rejects(
            device2.completeUpload(first.upload.id, actor),
            /no longer available/,
          );
          assert.equal(uploadSignatures, signaturesBeforeDeletedRetry);
          const expiredInput = { ...input, idempotencyKey: randomUUID() };
          const expired = await device1.createUpload(expiredInput, actor);
          await db.query(
            `UPDATE asset_uploads SET created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE id=$1`,
            [expired.upload.id],
          );
          await assert.rejects(
            device2.createUpload(expiredInput, actor),
            (error: unknown) =>
              (error as { apiCode: string }).apiCode === "ASSET_UPLOAD_EXPIRED",
          );
        },
      );
      await t.test(
        "standalone upload destination is durable, tenant scoped and falls back when the folder is deleted",
        async () => {
          const library = createPostgresAssetLibraryService(db);
          const folder = (
            await library.createFolder(
              { name: "上传目标", idempotencyKey: randomUUID() },
              actor,
            )
          ).folder;
          const foreignFolder = (
            await library.createFolder(
              { name: "他人目标", idempotencyKey: randomUUID() },
              other,
            )
          ).folder;
          const input = {
            originalFileName: "library.png",
            mimeType: "image/png",
            byteSize: 4,
            assetKind: "upload" as const,
            purpose: "image" as const,
            libraryFolderId: folder.id,
            idempotencyKey: randomUUID(),
          };
          await assert.rejects(
            device1.createUpload(
              {
                ...input,
                libraryFolderId: foreignFolder.id,
                idempotencyKey: randomUUID(),
              },
              actor,
            ),
            (error: unknown) =>
              (error as { apiCode: string }).apiCode === "RESOURCE_NOT_FOUND",
          );
          const first = await device1.createUpload(input, actor);
          await assert.rejects(
            device1.createUpload({ ...input, libraryFolderId: null }, actor),
            /different metadata/,
          );
          await device1.completeUpload(first.upload.id, actor);
          assert.equal(
            (await library.listItems({ folderId: folder.id }, actor)).items[0]
              ?.assetId,
            first.asset.id,
          );
          const secondInput = { ...input, idempotencyKey: randomUUID() };
          const second = await device1.createUpload(secondInput, actor);
          await library.deleteFolder(folder.id, actor);
          // Retrying preparation keeps the original intent; completion resolves deleted targets to unclassified.
          await device2.createUpload(secondInput, actor);
          await device2.completeUpload(second.upload.id, actor);
          assert.equal(
            (
              await library.listItems(
                { folderId: null, search: "library.png" },
                actor,
              )
            ).items.length,
            2,
          );
          await device2.completeUpload(first.upload.id, actor);
          assert.equal(
            (
              await library.listItems(
                { folderId: null, search: "library.png" },
                actor,
              )
            ).items.length,
            2,
          );
        },
      );
      await t.test(
        "uploads, generated, edits and crops enroll only after completion; concurrent retries preserve user metadata",
        async () => {
          for (const kind of ["upload", "generated", "edit", "crop"] as const) {
            const before = await count();
            const created = await start("image", kind);
            assert.equal(await count(), before);
            await Promise.all([
              device1.completeUpload(created.upload.id, actor),
              device2.completeUpload(created.upload.id, actor),
            ]);
            assert.equal(await count(), before + 1);
            originalId = created.asset.id;
          }
          const created = await start("image");
          await device1.completeUpload(created.upload.id, actor);
          await db.query(
            `UPDATE asset_library_items SET name='保留用户名称',favorite=true,state='trash',trashed_at=now(),trash_expires_at=now()+interval '720 hours' WHERE asset_id=$1`,
            [created.asset.id],
          );
          await device2.completeUpload(created.upload.id, actor);
          const row = (
            await db.query(
              `SELECT name,favorite,state FROM asset_library_items WHERE asset_id=$1`,
              [created.asset.id],
            )
          ).rows[0];
          assert.deepEqual(row, {
            name: "保留用户名称",
            favorite: true,
            state: "trash",
          });
          await db.query(
            `UPDATE asset_library_items SET state='expired',trashed_at=now()-interval '721 hours',trash_expires_at=now()-interval '1 hour' WHERE asset_id=$1`,
            [created.asset.id],
          );
          await device1.completeUpload(created.upload.id, actor);
          assert.equal(
            (
              await db.query(
                `SELECT state FROM asset_library_items WHERE asset_id=$1`,
                [created.asset.id],
              )
            ).rows[0].state,
            "expired",
          );
        },
      );
      await t.test(
        "legacy, masks, previews and thumbnails never appear independently; same-workspace completed originals protect thumbnails",
        async () => {
          const before = await count();
          for (const [purpose, kind] of [
            [undefined, "upload"],
            ["mask", "edit"],
            ["preview", "preview"],
            ["thumbnail", "thumbnail"],
          ] as const) {
            const created = await start(purpose, kind);
            await device1.completeUpload(created.upload.id, actor);
          }
          assert.equal(await count(), before);
          const thumbnail = await start("thumbnail", "thumbnail", originalId);
          thumbnailId = thumbnail.asset.id;
          await Promise.all([
            device1.completeUpload(thumbnail.upload.id, actor),
            device2.completeUpload(thumbnail.upload.id, actor),
          ]);
          assert.equal(
            (
              await db.query(
                `SELECT child_asset_id FROM asset_derivatives WHERE parent_asset_id=$1`,
                [originalId],
              )
            ).rows[0].child_asset_id,
            thumbnailId,
          );
          await assert.rejects(
            () => device2.completeUpload(thumbnail.upload.id, other),
            { statusCode: 404 },
          );
          await assert.rejects(
            () =>
              device2.createUpload(
                {
                  originalFileName: "cross.png",
                  mimeType: "image/png",
                  byteSize: 4,
                  assetKind: "thumbnail",
                  purpose: "thumbnail",
                  thumbnailParentAssetId: originalId,
                  idempotencyKey: randomUUID(),
                },
                other,
              ),
            { statusCode: 404 },
          );
          await assert.rejects(
            () => start("thumbnail", "thumbnail", thumbnailId),
            { statusCode: 404 },
          );
          assert.equal(await count(), before);
        },
      );
      await t.test(
        "upload idempotency includes purpose and parent; expired or invalid completions do not enroll",
        async () => {
          const request = {
            projectId: project.id,
            originalFileName: "same.png",
            mimeType: "image/png",
            byteSize: 4,
            assetKind: "upload" as const,
            purpose: "image" as const,
            idempotencyKey: randomUUID(),
          };
          const created = await device1.createUpload(request, actor);
          assert.equal(
            (await device2.createUpload(request, actor)).asset.id,
            created.asset.id,
          );
          await assert.rejects(
            () => device2.createUpload({ ...request, purpose: "mask" }, actor),
            { statusCode: 409 },
          );
          await db.query(
            `UPDATE asset_uploads SET created_at=now()-interval '1 hour',expires_at=now()-interval '1 second' WHERE id=$1`,
            [created.upload.id],
          );
          await assert.rejects(
            () => device2.completeUpload(created.upload.id, actor),
            { apiCode: "ASSET_UPLOAD_EXPIRED" },
          );
          const invalid = await start("image");
          const badService = createPostgresAssetService(db, {
            objectStorage: {
              ...storage,
              async getObjectMetadata() {
                return { byteSize: 99, mimeType: "image/png" };
              },
            },
          });
          await assert.rejects(
            () => badService.completeUpload(invalid.upload.id, actor),
            { apiCode: "ASSET_VALIDATION_FAILED" },
          );
          assert.equal(
            (
              await db.query(
                `SELECT count(*)::int AS count FROM asset_library_items WHERE asset_id=ANY($1::uuid[])`,
                [[created.asset.id, invalid.asset.id]],
              )
            ).rows[0].count,
            0,
          );
        },
      );
      await t.test(
        "backfill previews, resumes, skips released/unknown images, and never revives deleted entries",
        async () => {
          for (const [purpose, released] of [
            ["image", false],
            ["image", false],
            ["image", true],
            ["legacy", false],
          ] as const) {
            await db.query(
              `INSERT INTO assets(id,workspace_id,origin_project_id,created_by_user_id,object_key,original_file_name,mime_type,byte_size,asset_kind,status,library_purpose,quota_released_at)
          VALUES ($1::uuid,$2,$3,$4,$1::text,'history.png','image/png',4,'upload','completed',$5,CASE WHEN $6 THEN now() END)`,
              [
                randomUUID(),
                actor.workspaceId,
                project.id,
                actor.userId,
                purpose,
                released,
              ],
            );
          }
          const before = await count();
          const preview = await backfillWorkspaceLibrary(db, {
            workspaceId: actor.workspaceId,
            limit: 1,
          });
          assert.equal(preview.candidates, 1);
          assert(preview.nextCursor);
          assert.equal(await count(), before);
          const first = await backfillWorkspaceLibrary(db, {
            workspaceId: actor.workspaceId,
            limit: 1,
            apply: true,
          });
          assert.equal(await count(), before + 1);
          await backfillWorkspaceLibrary(db, {
            workspaceId: actor.workspaceId,
            cursor: first.nextCursor!,
            apply: true,
          });
          assert.equal(await count(), before + 2);
          assert.equal(
            (
              await backfillWorkspaceLibrary(db, {
                workspaceId: actor.workspaceId,
                apply: true,
              })
            ).candidates,
            0,
          );
        },
      );
      await t.test(
        "official worker success enrolls in its settlement transaction; object failures do not enroll",
        async () => {
          const provider = (
            await db.query(
              `INSERT INTO official_provider_revisions(display_name,protocol,base_url,credential_envelope) VALUES ('Test','openai-compatible','https://example.invalid/v1','{}') RETURNING id`,
            )
          ).rows[0].id;
          const model = (
            await db.query(
              `INSERT INTO official_models(provider_revision_id,public_name,upstream_model_id,price_1k) VALUES ($1,'Test','test',1) RETURNING id`,
              [provider],
            )
          ).rows[0].id;
          await db.query(
            `INSERT INTO credit_accounts(user_id,available_balance,reserved_balance) VALUES ($1,10,2)`,
            [actor.userId],
          );
          const task = async () => {
            const id = randomUUID();
            await db.query(
              `INSERT INTO official_generation_tasks(id,workspace_id,project_id,user_id,client_task_id,idempotency_key,model_id,provider_revision_id,model_public_name,upstream_model_id,resolution,price,operation_type,status)
          VALUES ($1::uuid,$2,$3,$4,$1::uuid,$1::text,$5,$6,'Test','test','1K',1,'generate','running')`,
              [
                id,
                actor.workspaceId,
                project.id,
                actor.userId,
                model,
                provider,
              ],
            );
            return {
              id,
              workspace_id: actor.workspaceId,
              project_id: project.id,
              user_id: actor.userId,
              price: 1,
            };
          };
          const bytes = Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC",
            "base64",
          );
          const workerStorage = {
            async getObjectBytes() {
              return bytes;
            },
            async putObject() {},
            async deleteObject() {},
          };
          const before = await count();
          const success = await task();
          let commits = 0;
          let deletes = 0;
          // Execute the real COMMIT and drop only its acknowledgement.
          const disconnected = {
            query: db.query.bind(db),
            async connect() {
              const client = await db.connect();
              return {
                release: () => client.release(),
                async query(sql: string, values?: unknown[]) {
                  const result = await client.query(sql, values);
                  if (sql === "COMMIT" && ++commits === 2)
                    throw new Error("commit acknowledgement lost");
                  return result;
                },
              };
            },
          } as unknown as typeof db;
          await persistOfficialGenerationSuccess(
            disconnected,
            {
              ...workerStorage,
              async deleteObject() {
                deletes++;
              },
            },
            success,
            bytes,
          );
          assert.equal(commits, 2);
          assert.equal(deletes, 0);
          assert.equal(await count(), before + 1);
          assert.equal(
            (
              await db.query(
                `SELECT billing_status FROM official_generation_tasks WHERE id=$1`,
                [success.id],
              )
            ).rows[0].billing_status,
            "captured",
          );
          const failed = await task();
          await assert.rejects(() =>
            persistOfficialGenerationSuccess(
              db,
              {
                ...workerStorage,
                async putObject() {
                  throw new Error("storage failed");
                },
              },
              failed,
              bytes,
            ),
          );
          assert.equal(await count(), before + 1);
        },
      );
      await t.test(
        "GC skips enrollment locks and rechecks committed library protection",
        async () => {
          const id = randomUUID();
          await db.query(
            `INSERT INTO assets(id,workspace_id,origin_project_id,created_by_user_id,object_key,original_file_name,mime_type,byte_size,asset_kind,status,library_purpose,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,'race.png','image/png',4,'upload','completed','image',now()-interval '30 days',now()-interval '30 days')`,
            [
              id,
              actor.workspaceId,
              project.id,
              actor.userId,
              `workspaces/${actor.workspaceId}/projects/${project.id}/uploads/${id}.png`,
            ],
          );
          const deleted: string[] = [];
          const gc = createPostgresAssetMaintenanceService(db, {
            ...storage,
            async objectExists() {
              return true;
            },
            async listObjectsPage() {
              return { objects: [], nextStartAfter: null };
            },
            async deleteObject(key) {
              deleted.push(key);
            },
          });
          const client = await db.connect();
          try {
            await client.query("BEGIN");
            await lockWorkspaceStorageQuota(client, actor.workspaceId);
            await enrollCompletedLibraryImages(client, actor.workspaceId, [id]);
            const batch = await gc.maintainAssetBatch({
              apply: true,
              cutoff: new Date(Date.now() - 7 * 86400_000),
            });
            assert.equal(
              batch.items.find((item) => item.assetId === id)?.action,
              "skipped_locked",
            );
            await client.query("COMMIT");
          } finally {
            await client.query("ROLLBACK").catch(() => undefined);
            client.release();
          }
          const after = await gc.maintainAssetBatch({
            apply: true,
            cutoff: new Date(Date.now() - 7 * 86400_000),
          });
          assert.equal(
            after.items.find((item) => item.assetId === id)?.reason,
            "library_reference",
          );
          assert.deepEqual(deleted, []);
        },
      );
      await t.test(
        "deleting the source canvas retains library originals and thumbnails; insufficient quota rolls completion back",
        async () => {
          const pending = await start("image");
          const used = createPostgresWorkspaceUsageService(db);
          await projects.deleteProject(project.id, actor);
          assert.equal(
            (await device2.getAsset(originalId, actor)).asset.status,
            "completed",
          );
          assert.equal(
            (await device2.getAsset(thumbnailId, actor)).asset.status,
            "completed",
          );
          const currentUsage = (await used.getCurrentUsage(actor)).storage
            .totalBytes;
          await db.query(
            `UPDATE workspaces SET storage_quota_bytes=$2 WHERE id=$1`,
            [actor.workspaceId, currentUsage + 2],
          );
          const before = await count();
          await assert.rejects(
            () => device2.completeUpload(pending.upload.id, actor),
            { apiCode: "QUOTA_EXCEEDED" },
          );
          assert.equal(await count(), before);
          assert.equal(
            (
              await db.query(`SELECT status FROM assets WHERE id=$1`, [
                pending.asset.id,
              ])
            ).rows[0].status,
            "pending",
          );
          await db.query(
            `UPDATE workspaces SET storage_quota_bytes=$2 WHERE id=$1`,
            [actor.workspaceId, currentUsage + 4],
          );
          await device2.completeUpload(pending.upload.id, actor);
          assert.equal(await count(), before + 1);
        },
      );
    } finally {
      await pool?.end();
      await control
        .query(`DROP SCHEMA IF EXISTS "${schema}_admin" CASCADE`)
        .catch(() => undefined);
      await control
        .query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
        .catch(() => undefined);
      await control.end();
    }
  },
);
