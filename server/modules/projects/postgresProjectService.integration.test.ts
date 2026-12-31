import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";
import { isolateCurrentSchemaSql } from "../../dist/db/schemaBaseline.js";
import { loadDotEnv } from "../../dist/env/loadDotEnv.js";
import { AuthServiceError } from "../../dist/modules/auth/service.js";
import { createPostgresProjectService } from "../../dist/modules/projects/postgresProjectService.js";

loadDotEnv();

const databaseUrl = process.env.DATABASE_URL;

test(
  "PostgreSQL project service isolates two workspaces through real constraints and queries",
  {
    skip: databaseUrl ? false : "DATABASE_URL is not configured",
  },
  async (t) => {
    const schemaName = `project_test_${randomUUID().replaceAll("-", "")}`;
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });

    try {
      await pool.query(`CREATE SCHEMA "${schemaName}"`);
      await pool.query(`SET search_path TO "${schemaName}", public`);

      await pool.query(
        isolateCurrentSchemaSql(
          await readFile(
            join(
              process.cwd(),
              "server",
              "db",
              "migrations",
              "0001_current_schema.sql",
            ),
            "utf8",
          ),
          schemaName,
        ),
      );

      await pool.query(
        isolateCurrentSchemaSql(
          await readFile(
            join(
              process.cwd(),
              "server/db/migrations/0048_add_asset_library_foundation.sql",
            ),
            "utf8",
          ),
          schemaName,
        ),
      );

      await pool.query(`
      INSERT INTO "user" (id, name, email, email_verified, username, display_username)
      VALUES
        ('user-a', 'A', 'a-project-test@example.com', true, 'project_a', 'project_a'),
        ('user-b', 'B', 'b-project-test@example.com', true, 'project_b', 'project_b')
    `);
      await pool.query(`
      INSERT INTO workspaces (id, name, owner_user_id)
      VALUES
        ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'A workspace', 'user-a'),
        ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'B workspace', 'user-b')
    `);
      await pool.query(`
      INSERT INTO workspace_members (workspace_id, user_id, role)
      VALUES
        ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'user-a', 'owner'),
        ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'user-b', 'owner')
    `);

      const service = createPostgresProjectService(pool);
      const actorA = {
        userId: "user-a",
        workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      };
      const actorB = {
        userId: "user-b",
        workspaceId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      };
      const clientProjectId = "11111111-1111-4111-8111-111111111111";
      const createdA = await service.createProject(
        { id: clientProjectId, name: "A project" },
        actorA,
      );
      const retriedA = await service.createProject(
        { id: clientProjectId, name: "A project" },
        actorA,
      );
      const createdB = await service.createProject(
        { name: "B project" },
        actorB,
      );

      assert.equal(createdA.project.id, clientProjectId);
      assert.deepEqual(retriedA, createdA);

      assert.deepEqual(
        (await service.listProjects({}, actorA)).projects.map(
          (project) => project.id,
        ),
        [createdA.project.id],
      );
      assert.deepEqual(
        (await service.listProjects({}, actorB)).projects.map(
          (project) => project.id,
        ),
        [createdB.project.id],
      );
      await assert.rejects(
        () => service.getProject(createdB.project.id, actorA),
        (error: unknown) =>
          error instanceof AuthServiceError &&
          error.statusCode === 404 &&
          error.apiCode === "RESOURCE_NOT_FOUND",
      );

      const archived = await service.archiveProject(
        createdA.project.id,
        actorA,
      );
      assert(archived.project.archivedAt);
      assert.equal(
        (await service.listProjects({ status: "active" }, actorA)).projects
          .length,
        0,
      );
      assert.equal(
        (await service.listProjects({ status: "archived" }, actorA)).projects
          .length,
        1,
      );

      await service.restoreProject(createdA.project.id, actorA);
      await service.renameProject(
        createdA.project.id,
        { name: "A renamed" },
        actorA,
      );
      assert.equal(
        (await service.getProject(createdA.project.id, actorA)).project.name,
        "A renamed",
      );
      const sharedProject = await service.createProject(
        { name: "A shared project" },
        actorA,
      );
      const uniqueAssetId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const sharedAssetId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
      await pool.query(
        `
          INSERT INTO assets (
            id, workspace_id, origin_project_id, created_by_user_id, object_key,
            original_file_name, mime_type, byte_size, asset_kind, status
          ) VALUES
            ($1, $3, $4, 'user-a', $5, 'unique.png', 'image/png', 100, 'generated', 'completed'),
            ($2, $3, $4, 'user-a', $6, 'shared.png', 'image/png', 200, 'generated', 'completed')
        `,
        [
          uniqueAssetId,
          sharedAssetId,
          actorA.workspaceId,
          createdA.project.id,
          `workspaces/${actorA.workspaceId}/projects/${createdA.project.id}/generated/2026-07-15/${uniqueAssetId}.png`,
          `workspaces/${actorA.workspaceId}/projects/${createdA.project.id}/generated/2026-07-15/${sharedAssetId}.png`,
        ],
      );
      await pool.query(
        `
          INSERT INTO project_nodes (
            project_id, node_id, node_type, position_x, position_y
          ) VALUES
            ($1, 'unique-asset-node', 'image', 0, 0),
            ($2, 'shared-asset-node', 'image', 0, 0)
        `,
        [createdA.project.id, sharedProject.project.id],
      );
      await pool.query(
        `
          INSERT INTO asset_references (
            workspace_id, asset_id, project_id, node_id, reference_role
          ) VALUES
            ($1, $2, $3, 'unique-asset-node', 'result'),
            ($1, $4, $5, 'shared-asset-node', 'result')
        `,
        [
          actorA.workspaceId,
          uniqueAssetId,
          createdA.project.id,
          sharedAssetId,
          sharedProject.project.id,
        ],
      );
      await pool.query(
        `
          INSERT INTO project_snapshots (
            project_id, project_version, last_sequence, snapshot_type,
            schema_version, record_json, byte_size, asset_manifest_json, is_valid
          ) VALUES ($1, 0, 0, 'manual', 1, '{}'::jsonb, 2, $2::jsonb, true)
        `,
        [createdA.project.id, JSON.stringify([uniqueAssetId])],
      );

      const deleteResponse = await service.deleteProject(
        createdA.project.id,
        actorA,
      );
      assert.deepEqual(deleteResponse, { ok: true, releasedBytes: 100 });
      assert.equal(
        (
          await pool.query(
            `SELECT count(*)::integer AS count FROM asset_references WHERE project_id = $1`,
            [createdA.project.id],
          )
        ).rows[0]?.count,
        0,
      );
      assert.equal(
        (
          await pool.query(
            `SELECT count(*)::integer AS count FROM asset_references WHERE project_id = $1 AND asset_id = $2`,
            [sharedProject.project.id, sharedAssetId],
          )
        ).rows[0]?.count,
        1,
      );
      assert.equal(
        (
          await pool.query(
            `SELECT is_valid FROM project_snapshots WHERE project_id = $1`,
            [createdA.project.id],
          )
        ).rows[0]?.is_valid,
        false,
      );
      await assert.rejects(
        () => service.getProject(createdA.project.id, actorA),
        AuthServiceError,
      );

      await t.test(
        "scoped, bounded previews resolve nested groups and only readable images",
        async () => {
          const projectId = sharedProject.project.id;
          const empty = await service.createProject({ name: "Empty" }, actorA);
          await pool.query(
            `INSERT INTO project_nodes (
             project_id, node_id, node_type, parent_node_id, position_x, position_y,
             width, height, updated_at, deleted_at
           ) VALUES
             ($1, 'outer', 'groupNode', NULL, 100, -20, 900, 500, '2025-01-01', NULL),
             ($1, 'inner', 'groupNode', 'outer', 10, 30, 500, 400, '2025-01-01', NULL),
             ($1, 'legacy', 'imageNode', 'inner', 2, -4, 256, 128, '2025-01-04', NULL),
             ($1, 'preview', 'imageNode', NULL, 1, 1, NULL, NULL, '2025-01-03', NULL),
             ($1, 'original', 'imageNode', NULL, 2, 2, NULL, NULL, '2025-01-02', NULL),
             ($1, 'mask', 'imageNode', NULL, 3, 3, NULL, NULL, '2025-02-04', NULL),
             ($1, 'mask-thumb', 'imageNode', NULL, 4, 4, NULL, NULL, '2025-02-03', NULL),
             ($1, 'invalid', 'imageNode', NULL, 5, 5, NULL, NULL, '2025-02-02', NULL),
             ($1, 'text', 'textNode', NULL, 6, 6, NULL, NULL, '2025-02-01', NULL),
             ($1, 'deleted', 'imageNode', NULL, 7, 7, NULL, NULL, now(), now()),
             ($2, 'other-user', 'textNode', NULL, 0, 0, NULL, NULL, now(), NULL)`,
            [projectId, createdB.project.id],
          );
          const assets = await pool.query<{
            id: string;
            original_file_name: string;
          }>(
            `INSERT INTO assets (
             workspace_id, origin_project_id, created_by_user_id, object_key, original_file_name,
             mime_type, byte_size, asset_kind, library_purpose, status
           )
           SELECT $1, $2, 'user-a', 'project-preview/' || filename, filename, mime, 100, kind, purpose, status
           FROM (VALUES
             ('derived', 'image/webp', 'thumbnail', 'thumbnail', 'completed'),
             ('old-thumb', 'image/png', 'thumbnail', 'legacy', 'completed'),
             ('preview', 'image/png', 'preview', 'legacy', 'completed'),
             ('original', 'image/png', 'generated', 'legacy', 'completed'),
             ('mask', 'image/png', 'upload', 'mask', 'completed'),
             ('mask-thumb', 'image/webp', 'thumbnail', 'thumbnail', 'completed'),
             ('pending', 'image/webp', 'thumbnail', 'thumbnail', 'pending'),
             ('gone', 'image/png', 'upload', 'image', 'deleted'),
             ('video', 'video/mp4', 'video', 'video', 'completed')
           ) AS seed(filename, mime, kind, purpose, status)
           RETURNING id, original_file_name`,
            [actorA.workspaceId, projectId],
          );
          const ids = Object.fromEntries(
            assets.rows.map((asset) => [asset.original_file_name, asset.id]),
          );
          await pool.query(
            `INSERT INTO asset_derivatives (workspace_id, parent_asset_id, child_asset_id)
           VALUES ($1, $2, $3), ($1, $4, $5), ($1, $6, $7)`,
            [
              actorA.workspaceId,
              sharedAssetId,
              ids.derived,
              ids.mask,
              ids["mask-thumb"],
              ids.original,
              ids.pending,
            ],
          );
          await pool.query(
            `INSERT INTO asset_references (workspace_id, project_id, node_id, asset_id, reference_role)
           SELECT $1, $2, refs.node_id, a.id, refs.role
           FROM (VALUES
             ('legacy', 'old-thumb', 'thumbnail'), ('legacy', 'preview', 'preview'),
             ('preview', 'preview', 'preview'), ('preview', 'original', 'source'),
             ('original', 'original', 'result'), ('mask', 'mask', 'mask'),
             ('mask', 'old-thumb', 'thumbnail'), ('mask-thumb', 'mask-thumb', 'thumbnail'),
             ('invalid', 'mask', 'source'), ('invalid', 'pending', 'thumbnail'),
             ('invalid', 'gone', 'source'), ('invalid', 'video', 'result'),
             ('deleted', 'original', 'result')
           ) AS refs(node_id, filename, role)
           JOIN assets a ON a.workspace_id = $1 AND a.original_file_name = refs.filename`,
            [actorA.workspaceId, projectId],
          );

          const page = await service.listProjects(
            { includePreview: true },
            actorA,
          );
          assert.equal(page.projects.length, 2);
          assert.deepEqual(
            page.projects.find((p) => p.id === empty.project.id)?.previewNodes,
            [],
          );
          const nodes = page.projects.find(
            (p) => p.id === projectId,
          )?.previewNodes;
          assert(nodes);
          assert.deepEqual(
            nodes.map((node) => [node.id, node.assetId]),
            [
              ["shared-asset-node", ids.derived],
              ["legacy", ids["old-thumb"]],
              ["preview", ids.preview],
              ["original", ids.original],
              ["mask", null],
              ["mask-thumb", null],
              ["invalid", null],
              ["text", null],
            ],
          );
          assert.deepEqual(nodes[1], {
            id: "legacy",
            nodeType: "imageNode",
            x: 112,
            y: 6,
            width: 256,
            height: 128,
            assetId: ids["old-thumb"],
          });
          assert.equal(nodes[2]?.width, 120);
          assert.equal(nodes[2]?.height, 90);
          const other = await service.listProjects(
            { includePreview: true },
            actorB,
          );
          assert.equal(other.projects.length, 1);
          assert.deepEqual(
            other.projects[0]?.previewNodes?.map((node) => node.id),
            ["other-user"],
          );
        },
      );
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await pool.end();
    }
  },
);
