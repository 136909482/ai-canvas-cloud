import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import pg from "pg";
import { isolateCurrentSchemaSql } from "../../dist/db/schemaBaseline.js";
import { loadDotEnv } from "../../dist/env/loadDotEnv.js";
import { createPostgresAssetMaintenanceService } from "../../dist/modules/assets/postgresAssetMaintenance.js";
import type { AssetMaintenanceObjectStorage } from "../../dist/modules/assets/assetMaintenance.js";
import { createPostgresProjectService } from "../../dist/modules/projects/postgresProjectService.js";
import { replaceNodeAssetReferences } from "../../dist/modules/project-graph/postgresAssetReferences.js";
import { createPostgresWorkspaceUsageService } from "../../dist/modules/workspaces/usage.js";

loadDotEnv();

test(
  "library foundation protects personal assets, quota and derivatives without enrolling legacy images",
  {
    skip: process.env.DATABASE_URL ? false : "DATABASE_URL is not configured",
  },
  async (t) => {
    const schema = `library_${randomUUID().replaceAll("-", "")}`;
    const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
    let pool: pg.Pool | undefined;
    try {
      await admin.connect();
      await admin.query(`CREATE SCHEMA "${schema}"`);
      const db = (pool = new pg.Pool({
        connectionString: process.env.DATABASE_URL,
        max: 5,
        options: `-c search_path=${schema},public`,
      }));
      const directory = join(process.cwd(), "server/db/migrations");
      for (const file of (await readdir(directory))
        .filter((f) => f.endsWith(".sql"))
        .sort()) {
        await db.query(
          isolateCurrentSchemaSql(
            await readFile(join(directory, file), "utf8"),
            schema,
          ),
        );
      }
      const workspaceId = randomUUID();
      const otherWorkspace = randomUUID();
      await db.query(
        `INSERT INTO "user" (id,name,email,email_verified,username,display_username) VALUES ('library-a','A','library-a@test.invalid',true,'library_a','library_a'),('library-b','B','library-b@test.invalid',true,'library_b','library_b')`,
      );
      await db.query(
        `INSERT INTO workspaces(id,name,owner_user_id) VALUES ($1,'A','library-a'),($2,'B','library-b')`,
        [workspaceId, otherWorkspace],
      );
      await db.query(
        `INSERT INTO workspace_members(workspace_id,user_id,role) VALUES ($1,'library-a','owner'),($2,'library-b','owner')`,
        [workspaceId, otherWorkspace],
      );
      const actor = { workspaceId, userId: "library-a" };
      const otherActor = { workspaceId: otherWorkspace, userId: "library-b" };
      const projects = createPostgresProjectService(db);
      const projectId = (
        await projects.createProject({ name: "Source" }, actor)
      ).project.id;
      const secondProjectId = (
        await projects.createProject({ name: "Reuse" }, actor)
      ).project.id;
      const usage = createPostgresWorkspaceUsageService(db);
      const objects = new Set<string>();
      const removed: string[] = [];
      const storage: AssetMaintenanceObjectStorage = {
        async createPresignedUpload() {
          throw new Error("not used");
        },
        async createPresignedDownload() {
          throw new Error("not used");
        },
        async getObjectMetadata() {
          throw new Error("not used");
        },
        async calculateObjectSha256() {
          throw new Error("not used");
        },
        async listObjectsPage() {
          return { objects: [], nextStartAfter: null };
        },
        async objectExists(key) {
          return objects.has(key);
        },
        async deleteObject(key) {
          removed.push(key);
          objects.delete(key);
        },
      };
      const gc = createPostgresAssetMaintenanceService(db, storage);
      const cutoff = new Date(Date.now() - 7 * 86400_000);
      async function asset(bytes = 10, purpose = "image", released = false) {
        const id = randomUUID();
        const key = `workspaces/${workspaceId}/projects/${projectId}/uploads/${id}.png`;
        await db.query(
          `INSERT INTO assets(id,workspace_id,origin_project_id,created_by_user_id,object_key,original_file_name,mime_type,byte_size,asset_kind,status,library_purpose,created_at,updated_at,quota_released_at)
        VALUES ($1,$2,$3,'library-a',$4,'image.png','image/png',$5,$6,'completed',$7,now()-interval '90 days',now()-interval '90 days',CASE WHEN $8 THEN now()-interval '60 days' END)`,
          [
            id,
            workspaceId,
            projectId,
            key,
            bytes,
            purpose === "thumbnail" ? "thumbnail" : "upload",
            purpose,
            released,
          ],
        );
        objects.add(key);
        return id;
      }
      async function enroll(id: string) {
        await db.query(
          `INSERT INTO asset_library_items(workspace_id,asset_id,name) VALUES ($1,$2,'image.png')`,
          [workspaceId, id],
        );
      }
      async function reference(
        id: string,
        targetProject: string,
        nodeId: string,
      ) {
        await db.query(
          `INSERT INTO project_nodes(project_id,node_id,node_type,position_x,position_y) VALUES ($1,$2,'image',0,0) ON CONFLICT DO NOTHING`,
          [targetProject, nodeId],
        );
        await db.query(
          `INSERT INTO asset_references(workspace_id,asset_id,project_id,node_id,reference_role) VALUES ($1,$2,$3,$4,'source')`,
          [workspaceId, id, targetProject, nodeId],
        );
      }
      async function trash(id: string, daysAgo: number) {
        await db.query(
          `UPDATE asset_library_items SET state='trash',trashed_at=now()-make_interval(days=>$3),trash_expires_at=now()-make_interval(days=>$3)+interval '720 hours' WHERE workspace_id=$1 AND asset_id=$2`,
          [workspaceId, id, daysAgo],
        );
      }
      const legacy = await asset(5, "legacy", true);
      await t.test(
        "reapplying the migration preserves released quota and does not backfill",
        async () => {
          await db.query(
            isolateCurrentSchemaSql(
              await readFile(
                join(directory, "0048_add_asset_library_foundation.sql"),
                "utf8",
              ),
              schema,
            ),
          );
          assert.equal(
            (
              await db.query(
                `SELECT count(*)::int AS count FROM asset_library_items`,
              )
            ).rows[0].count,
            0,
          );
          assert.equal(
            (await usage.getCurrentUsage(actor)).storage.usedBytes,
            0,
          );
          assert.equal(
            (
              await db.query(`SELECT library_purpose FROM assets WHERE id=$1`, [
                legacy,
              ])
            ).rows[0].library_purpose,
            "legacy",
          );
        },
      );
      const original = await asset();
      const thumbnail = await asset(2, "thumbnail");
      await enroll(original);
      await db.query(
        `INSERT INTO asset_derivatives(workspace_id,parent_asset_id,child_asset_id) VALUES ($1,$2,$3)`,
        [workspaceId, original, thumbnail],
      );
      await t.test(
        "cross-workspace entries, folders and thumbnails are rejected by real constraints",
        async () => {
          for (const sql of [
            `INSERT INTO asset_library_items(workspace_id,asset_id,name) VALUES ($1,$2,'foreign')`,
            `INSERT INTO asset_derivatives(workspace_id,parent_asset_id,child_asset_id) VALUES ($1,$2,$2)`,
          ])
            await assert.rejects(() =>
              db.query(sql, [otherWorkspace, original]),
            );
          const folder = (
            await db.query(
              `INSERT INTO asset_library_folders(workspace_id,name) VALUES ($1,'Folder') RETURNING id`,
              [otherWorkspace],
            )
          ).rows[0].id;
          await assert.rejects(
            () =>
              db.query(
                `UPDATE asset_library_items SET folder_id=$1 WHERE asset_id=$2`,
                [folder, original],
              ),
            (e: { code?: string }) => e.code === "23503",
          );
          await assert.rejects(
            () =>
              db.query(
                `INSERT INTO asset_derivatives(workspace_id,parent_asset_id,child_asset_id) VALUES ($1,$2,$3)`,
                [otherWorkspace, original, thumbnail],
              ),
            (e: { code?: string }) => e.code === "23503",
          );
          await assert.rejects(
            () =>
              db.query(
                `UPDATE asset_library_items SET state='trash' WHERE asset_id=$1`,
                [original],
              ),
            (e: { code?: string }) => e.code === "23514",
          );
          assert.equal(
            (await usage.getCurrentUsage(otherActor)).storage.usedBytes,
            0,
          );
          await assert.rejects(() =>
            usage.getCurrentUsage({ userId: "library-b", workspaceId }),
          );
        },
      );
      await t.test(
        "original and thumbnail count once across multiple canvas references and survive node deletion",
        async () => {
          await reference(original, projectId, "original");
          await reference(original, secondProjectId, "copy");
          assert.equal(
            (await usage.getCurrentUsage(actor)).storage.usedBytes,
            12,
          );
          const client = await db.connect();
          try {
            await client.query("BEGIN");
            await replaceNodeAssetReferences(client, workspaceId, projectId, {
              nodeId: "original",
              references: [],
            });
            await replaceNodeAssetReferences(
              client,
              workspaceId,
              secondProjectId,
              { nodeId: "copy", references: [] },
            );
            await client.query("COMMIT");
          } finally {
            client.release();
          }
          assert.equal(
            (
              await db.query(
                `SELECT quota_released_at FROM assets WHERE id=$1`,
                [original],
              )
            ).rows[0].quota_released_at,
            null,
          );
          assert.equal(
            (await usage.getCurrentUsage(actor)).storage.usedBytes,
            12,
          );
        },
      );
      await t.test(
        "deleting the source project keeps library quota and preview/apply both retain originals and thumbnails",
        async () => {
          assert.equal(
            (await projects.deleteProject(projectId, actor)).releasedBytes,
            0,
          );
          for (const apply of [false, true]) {
            const batch = await gc.maintainAssetBatch({
              apply,
              cutoff,
              batchSize: 100,
            });
            for (const id of [original, thumbnail]) {
              const item = batch.items.find((i) => i.assetId === id);
              assert.equal(item?.action, "retained");
              assert.equal(item?.reason, "library_reference");
            }
          }
          assert.equal(
            (await usage.getCurrentUsage(actor)).storage.usedBytes,
            12,
          );
          assert.equal(
            (await gc.cleanupUnreferencedAssetBatch({ cutoff })).items.some(
              (i) => i.assetId === original || i.assetId === thumbnail,
            ),
            false,
          );
        },
      );
      await t.test(
        "trash remains billable until its exact deadline and expiry starts the GC grace period",
        async () => {
          await trash(original, 29);
          assert.equal(
            (await usage.getCurrentUsage(actor)).storage.usedBytes,
            12,
          );
          await trash(original, 31);
          assert.equal(
            (await usage.getCurrentUsage(actor)).storage.usedBytes,
            0,
          );
          const batch = await gc.maintainAssetBatch({ apply: true, cutoff });
          assert.equal(
            batch.items.find((i) => i.assetId === original)?.reason,
            "grace_period",
          );
          assert.equal(
            batch.items.find((i) => i.assetId === thumbnail)?.reason,
            "grace_period",
          );
          const counts = await db.query(
            `SELECT count(*)::int AS count FROM asset_library_items WHERE asset_id=$1 AND state='trash'`,
            [original],
          );
          assert.equal(counts.rows[0].count, 1);
        },
      );
      await t.test(
        "an expired library entry continues protecting derived thumbnails through a surviving canvas",
        async () => {
          await db.query(
            `INSERT INTO project_nodes(project_id,node_id,node_type,position_x,position_y) VALUES ($1,'retained','image',0,0)`,
            [secondProjectId],
          );
          await db.query(
            `UPDATE workspaces SET storage_quota_bytes=11 WHERE id=$1`,
            [workspaceId],
          );
          const restore = await db.connect();
          try {
            await restore.query("BEGIN");
            await assert.rejects(
              () =>
                replaceNodeAssetReferences(
                  restore,
                  workspaceId,
                  secondProjectId,
                  {
                    nodeId: "retained",
                    references: [
                      { assetId: original, referenceRole: "source" },
                    ],
                  },
                ),
              (error: {
                apiCode?: string;
                details?: { requestedBytes?: number };
              }) =>
                error.apiCode === "QUOTA_EXCEEDED" &&
                error.details?.requestedBytes === 12,
            );
            await restore.query("ROLLBACK");
            await db.query(
              `UPDATE workspaces SET storage_quota_bytes=100 WHERE id=$1`,
              [workspaceId],
            );
            await restore.query("BEGIN");
            await replaceNodeAssetReferences(
              restore,
              workspaceId,
              secondProjectId,
              {
                nodeId: "retained",
                references: [{ assetId: original, referenceRole: "source" }],
              },
            );
            await restore.query("COMMIT");
          } finally {
            restore.release();
          }
          await trash(original, 45);
          assert.equal(
            (await usage.getCurrentUsage(actor)).storage.usedBytes,
            12,
          );
          const batch = await gc.maintainAssetBatch({ apply: true, cutoff });
          assert.equal(
            batch.items.find((i) => i.assetId === original)?.reason,
            "current_reference",
          );
          assert.equal(
            batch.items.find((i) => i.assetId === thumbnail)?.reason,
            "derivative_reference",
          );
          const client = await db.connect();
          try {
            await client.query("BEGIN");
            await replaceNodeAssetReferences(
              client,
              workspaceId,
              secondProjectId,
              { nodeId: "retained", references: [] },
            );
            await client.query("COMMIT");
          } finally {
            client.release();
          }
          const after = await gc.maintainAssetBatch({ apply: true, cutoff });
          assert.equal(
            after.items.find((i) => i.assetId === original)?.reason,
            "grace_period",
          );
          assert.equal(
            after.items.find((i) => i.assetId === thumbnail)?.reason,
            "grace_period",
          );
        },
      );
      await t.test(
        "GC skips a locked asset and converges after all retention and grace have elapsed",
        async () => {
          await db.query(
            `UPDATE assets SET updated_at=now()-interval '40 days',quota_released_at=now()-interval '40 days' WHERE id=ANY($1::uuid[])`,
            [[original, thumbnail]],
          );
          const client = await db.connect();
          try {
            await client.query("BEGIN");
            await client.query(`SELECT id FROM assets WHERE id=$1 FOR UPDATE`, [
              original,
            ]);
            const batch = await gc.maintainAssetBatch({ apply: true, cutoff });
            assert.equal(
              batch.items.find((i) => i.assetId === original)?.action,
              "skipped_locked",
            );
            await client.query("ROLLBACK");
          } finally {
            client.release();
          }
          await gc.maintainAssetBatch({ apply: true, cutoff });
          const count = removed.length;
          await gc.maintainAssetBatch({ apply: true, cutoff });
          assert.equal(removed.length, count);
          const statuses = await db.query(
            `SELECT status FROM assets WHERE id=ANY($1::uuid[])`,
            [[original, thumbnail]],
          );
          assert.ok(statuses.rows.every((r) => r.status === "deleted"));
          assert.equal(
            (
              await db.query(
                `SELECT count(*)::int AS count FROM asset_library_items WHERE asset_id=$1`,
                [original],
              )
            ).rows[0].count,
            1,
          );
        },
      );
    } finally {
      await pool?.end();
      await admin
        .query(`DROP SCHEMA IF EXISTS "${schema}_admin" CASCADE`)
        .catch(() => undefined);
      await admin
        .query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
        .catch(() => undefined);
      await admin.end();
    }
  },
);
