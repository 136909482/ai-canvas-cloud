import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import dns from "node:dns/promises";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import pg from "pg";
import sharp from "sharp";
import { isolateCurrentSchemaSql } from "../../dist/db/schemaBaseline.js";
import type { DbPool } from "../../dist/db/postgres.js";
import { createPostgresAdminOfficialGenerationService } from "../../dist/modules/admin/officialGenerationAdminService.js";
import {
  AdminAccessError,
  assertAdminAccess,
} from "../../dist/modules/admin/security.js";
import { createUnavailableAdminService } from "../../dist/modules/admin/service.js";
import { loadDotEnv } from "../../dist/env/loadDotEnv.js";
import { createPostgresOfficialGenerationService } from "../../dist/modules/official-generation/service.js";
import {
  createOfficialGenerationKeyring,
  openSecret,
  sealSecret,
} from "../../dist/modules/official-generation/crypto.js";
import { createOfficialGenerationWorker } from "../../dist/modules/official-generation/worker.js";
import type { OfficialImageRequestSnapshot } from "./imageRequest.js";

loadDotEnv();
const databaseUrl = process.env.DATABASE_URL;

test(
  "official model lifecycle preserves task snapshots and isolates accounts across devices",
  { skip: databaseUrl ? false : "DATABASE_URL is not configured" },
  async (t) => {
    const schema = `official_test_${randomUUID().replaceAll("-", "")}`;
    const admin = new pg.Client({ connectionString: databaseUrl });
    let pool: pg.Pool | undefined;
    const keyring = createOfficialGenerationKeyring({
      developmentSecret: "test-only-secret",
    });
    try {
      await admin.connect();
      await admin.query(`CREATE SCHEMA "${schema}"`);
      pool = new pg.Pool({
        connectionString: databaseUrl,
        max: 3,
        options: `-c search_path=${schema},public`,
      });
      for (const file of (
        await readdir(join(process.cwd(), "server/db/migrations"))
      )
        .filter((name) => name.endsWith(".sql"))
        .sort()) {
        await pool.query(
          isolateCurrentSchemaSql(
            await readFile(
              join(process.cwd(), "server/db/migrations", file),
              "utf8",
            ),
            schema,
          ),
        );
      }
      const actors = [
        { userId: "official_a", workspaceId: randomUUID() },
        { userId: "official_b", workspaceId: randomUUID() },
      ];
      const projects = [randomUUID(), randomUUID()];
      for (const [index, actor] of actors.entries()) {
        await pool.query(
          `INSERT INTO "user" (id,name,email,email_verified,user_no,username,display_username) VALUES ($1,$1,$2,true,$3,$1,$1)`,
          [actor.userId, `${actor.userId}@example.com`, 23001 + index],
        );
        await pool.query(
          `INSERT INTO workspaces (id,name,owner_user_id) VALUES ($1,'Test workspace',$2)`,
          [actor.workspaceId, actor.userId],
        );
        await pool.query(
          `INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'owner')`,
          [actor.workspaceId, actor.userId],
        );
        await pool.query(
          `INSERT INTO projects (id,workspace_id,name) VALUES ($1,$2,'Test project')`,
          [projects[index], actor.workspaceId],
        );
        await pool.query(
          `INSERT INTO user_feature_preferences (user_id,official_generation_enabled) VALUES ($1,true)`,
          [actor.userId],
        );
        await pool.query(
          `INSERT INTO credit_accounts (user_id,available_balance) VALUES ($1,100)`,
          [actor.userId],
        );
      }
      await pool.query(
        `INSERT INTO site_config_publications (singleton_id,revision_id,etag,config_json) VALUES (1,$1,$2,$3) ON CONFLICT (singleton_id) DO UPDATE SET config_json=EXCLUDED.config_json`,
        [
          randomUUID(),
          `"${"0".repeat(64)}"`,
          { features: { officialGenerationEnabled: true } },
        ],
      );
      const providerId = randomUUID();
      const modelId = randomUUID();
      await pool.query(
        `INSERT INTO official_provider_revisions (id,display_name,protocol,base_url,credential_envelope) VALUES ($1,'Test','openai-compatible','https://provider.example/v1','{}')`,
        [providerId],
      );
      await pool.query(
        `INSERT INTO official_models (id,provider_revision_id,public_name,upstream_model_id,price_1k,price_2k,price_4k,supports_edit,supports_references) VALUES ($1,$2,'公开名称','gpt-image-2',1,2,4,true,true)`,
        [modelId, providerId],
      );
      const options = { keyring, redemptionCodePepper: "test-only-pepper" };
      const deviceOne = createPostgresOfficialGenerationService(pool, options);
      const deviceTwo = createPostgresOfficialGenerationService(pool, options);
      const catalog = await deviceOne.listModels(actors[0]);
      assert.equal(catalog.models[0].parameterTemplate, "gpt-image");
      assert.doesNotMatch(
        JSON.stringify(catalog),
        /upstream_model_id|gpt-image-2|provider\.example/,
      );
      const input = {
        projectId: projects[0],
        modelId,
        clientTaskId: randomUUID(),
        idempotencyKey: randomUUID(),
        resolution: "2K" as const,
        ratio: "16:9",
        operationType: "generate" as const,
        prompt: "透明背景的小猫",
        quality: "high" as const,
        background: "transparent" as const,
      };
      const [created, concurrent] = await Promise.all([
        deviceOne.createTask(input, actors[0]),
        deviceTwo.createTask(input, actors[0]),
      ]);
      assert.equal(concurrent.task.id, created.task.id);
      assert.equal(concurrent.balance.reserved, 2);
      const emptyHealth = await deviceOne.getModelHealth(actors[1]);
      assert.deepEqual(emptyHealth.models, [
        {
          id: modelId,
          name: "公开名称",
          hours: Array(24).fill(null),
          successRate: null,
        },
      ]);
      await assert.rejects(
        () =>
          deviceOne.createTask(
            {
              ...input,
              clientTaskId: randomUUID(),
              idempotencyKey: randomUUID(),
              inputAssetIds: Array.from({ length: 8 }, () => randomUUID()),
              maskAssetId: randomUUID(),
            },
            actors[0],
          ),
        { apiCode: "VALIDATION_FAILED", statusCode: 400 },
      );
      assert.equal(created.balance.available, 98);
      const encrypted = (
        await pool.query(
          `SELECT request_envelope FROM official_generation_tasks WHERE id=$1`,
          [created.task.id],
        )
      ).rows[0].request_envelope;
      const snapshot = openSecret<OfficialImageRequestSnapshot>(
        encrypted,
        keyring,
      );
      assert.equal(snapshot.parameterTemplate, "gpt-image");
      assert.equal(snapshot.imageApiProtocol, "openai-images");
      assert.equal(snapshot.quality, "high");
      assert.equal(snapshot.background, "transparent");
      await pool.query(
        `UPDATE official_models SET parameter_template='nano-banana' WHERE id=$1`,
        [modelId],
      );
      assert.equal(
        (await deviceTwo.listModels(actors[0])).models[0].parameterTemplate,
        "nano-banana",
      );
      assert.equal(
        openSecret<OfficialImageRequestSnapshot>(encrypted, keyring)
          .parameterTemplate,
        "gpt-image",
      );
      const duplicate = await deviceTwo.createTask(input, actors[0]);
      assert.equal(duplicate.task.id, created.task.id);
      assert.equal(duplicate.balance.available, 98);
      const freshInput = {
        ...input,
        clientTaskId: randomUUID(),
        idempotencyKey: randomUUID(),
      };
      await deviceOne.updatePreferences({ enabled: false }, actors[0]);
      assert.deepEqual(await deviceTwo.createTask(input, actors[0]), duplicate);
      await assert.rejects(() => deviceTwo.createTask(freshInput, actors[0]), {
        apiCode: "OFFICIAL_GENERATION_DISABLED",
      });
      await assert.rejects(
        () => deviceTwo.createTask({ ...input, prompt: "changed" }, actors[0]),
        { apiCode: "VALIDATION_FAILED" },
      );
      await deviceOne.updatePreferences({ enabled: true }, actors[0]);
      await pool.query(
        "UPDATE site_config_publications SET config_json=jsonb_set(config_json,'{features,officialGenerationEnabled}','false') WHERE singleton_id=1",
      );
      assert.deepEqual(await deviceTwo.createTask(input, actors[0]), duplicate);
      await assert.rejects(() => deviceTwo.createTask(freshInput, actors[0]), {
        apiCode: "OFFICIAL_GENERATION_DISABLED",
      });
      await pool.query(
        "UPDATE site_config_publications SET config_json=jsonb_set(config_json,'{features,officialGenerationEnabled}','true') WHERE singleton_id=1",
      );
      assert.equal((await deviceTwo.getBalance(actors[0])).reserved, 2);
      for (const change of [
        { prompt: "另一张图" },
        { quality: "low" as const },
        { background: "opaque" as const },
        { ratio: "1:1" },
        { negativePrompt: "blur" },
        { inputAssetIds: [randomUUID()] },
        { editAssetId: randomUUID() },
        { maskAssetId: randomUUID() },
      ])
        await assert.rejects(
          () => deviceTwo.createTask({ ...input, ...change }, actors[0]),
          { apiCode: "VALIDATION_FAILED" },
        );
      assert.equal(
        (await deviceTwo.getTask(created.task.id, actors[0])).task.id,
        created.task.id,
      );
      assert.equal((await deviceTwo.listTasks(actors[1])).items.length, 0);
      await assert.rejects(
        () => deviceTwo.getTask(created.task.id, actors[1]),
        (error: unknown) =>
          (error as { statusCode: number }).statusCode === 404,
      );
      await assert.rejects(
        () =>
          deviceTwo.createTask(
            {
              ...input,
              clientTaskId: randomUUID(),
              idempotencyKey: randomUUID(),
            },
            actors[1],
          ),
        (error: unknown) =>
          (error as { statusCode: number }).statusCode === 404,
      );
      assert.equal((await deviceTwo.getBalance(actors[1])).available, 100);
      await assert.rejects(
        () =>
          deviceOne.createTask(
            {
              ...input,
              clientTaskId: randomUUID(),
              idempotencyKey: randomUUID(),
            },
            actors[0],
          ),
        { apiCode: "OFFICIAL_MODEL_UNAVAILABLE" },
      );
      await pool.query(
        "UPDATE official_models SET parameter_template='auto' WHERE id=$1",
        [modelId],
      );
      const own = await deviceTwo.createTask(
        {
          ...input,
          projectId: projects[1],
          clientTaskId: randomUUID(),
          idempotencyKey: randomUUID(),
        },
        actors[1],
      );
      assert.notEqual(own.task.id, created.task.id);
      assert.equal((await deviceOne.listTasks(actors[0])).items.length, 1);

      const adminSchema = `"${schema}_admin"`;
      const adminId = "official-admin";
      await pool.query(
        `INSERT INTO ${adminSchema}."user" (id,name,email,role,username,display_username)
         VALUES ($1,'Test admin','admin@example.com','super_admin','test_admin','test_admin')`,
        [adminId],
      );
      const database = pool;
      const qualify = (sql: string) =>
        sql
          .replaceAll("public.", `"${schema}".`)
          .replaceAll("admin.", `${adminSchema}.`);
      const isolatedAdminPool = {
        query: (sql: string, values?: unknown[]) =>
          database.query(qualify(sql), values),
        async connect() {
          const client = await database.connect();
          return {
            query: (sql: string, values?: unknown[]) =>
              client.query(qualify(sql), values),
            release: () => client.release(),
          };
        },
      } as unknown as DbPool;
      const management = (role: "super_admin" | "operator") =>
        createPostgresAdminOfficialGenerationService(isolatedAdminPool, {
          ...options,
          auditSecret: "test-only-audit-secret",
          adminService: {
            ...createUnavailableAdminService(),
            async requirePermission(_context, permission) {
              const principal = {
                id: adminId,
                username: "test_admin",
                role,
                status: "active" as const,
              };
              assertAdminAccess(principal, permission);
              return {
                admin: principal,
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
              };
            },
          },
        });
      const adminModels = management("super_admin");
      const updateModel = async (
        id: string,
        input: Parameters<typeof adminModels.createModel>[0],
        ctx: Parameters<typeof adminModels.updateModel>[2],
      ) => {
        const latest = (await adminModels.listModels(ctx)).items.find(
          (item) => item.id === id,
        );
        return adminModels.updateModel(
          id,
          { ...input, expectedUpdatedAt: latest?.updatedAt ?? "" },
          ctx,
        );
      };
      const context = { requestId: randomUUID() };
      await assert.rejects(
        () =>
          management("operator").setModelArchived(modelId, true, context, ""),
        (error: unknown) =>
          error instanceof AdminAccessError &&
          error.code === "ADMIN_ACCESS_DENIED",
      );
      await assert.rejects(
        () => adminModels.setModelArchived(randomUUID(), true, context, ""),
        (error: unknown) =>
          error instanceof AdminAccessError &&
          error.code === "RESOURCE_NOT_FOUND",
      );
      const isProviderConflict = (error: unknown) =>
        error instanceof AdminAccessError &&
        error.code === "OFFICIAL_PROVIDER_IN_USE" &&
        error.statusCode === 409;
      await assert.rejects(
        () => management("operator").deleteProvider(providerId, context),
        (error: unknown) =>
          error instanceof AdminAccessError &&
          error.code === "ADMIN_ACCESS_DENIED",
      );
      await assert.rejects(
        () => adminModels.deleteProvider(providerId, context),
        isProviderConflict,
      );
      const paused = await adminModels.setProviderEnabled(
        providerId,
        false,
        context,
      );
      assert.equal(paused.status, "disabled");
      assert.equal(paused.imageModelCount, 1);
      assert.deepEqual(
        await adminModels.setProviderEnabled(providerId, false, context),
        paused,
      );
      assert.equal(
        (await adminModels.listModels(context)).items[0].status,
        "active",
      );
      assert.deepEqual((await deviceTwo.listModels(actors[0])).models, []);
      assert.equal(
        (await deviceTwo.createTask(input, actors[0])).task.id,
        created.task.id,
      );
      await assert.rejects(
        () =>
          deviceOne.createTask(
            {
              ...input,
              idempotencyKey: randomUUID(),
              clientTaskId: randomUUID(),
            },
            actors[0],
          ),
        (error: unknown) =>
          (error as { apiCode: string }).apiCode ===
          "OFFICIAL_MODEL_UNAVAILABLE",
      );
      assert.equal((await deviceTwo.getBalance(actors[0])).available, 98);
      await adminModels.setProviderEnabled(providerId, true, context);
      assert.equal(
        (await deviceOne.listModels(actors[1])).models[0].id,
        modelId,
      );
      const originalVersion = (await adminModels.listModels(context)).items[0]
        .updatedAt;
      const [archived, repeatArchive] = await Promise.all([
        adminModels.setModelArchived(modelId, true, context, originalVersion),
        adminModels.setModelArchived(modelId, true, context, originalVersion),
      ]);
      assert.equal(archived.status, "disabled");
      assert.ok(archived.archivedAt);
      await assert.rejects(
        () => adminModels.deleteProvider(providerId, context),
        isProviderConflict,
      );
      assert.deepEqual(repeatArchive, archived);
      assert.deepEqual((await adminModels.listModels(context)).items, [
        archived,
      ]);
      assert.deepEqual((await deviceOne.listModels(actors[0])).models, []);
      assert.deepEqual((await deviceTwo.listModels(actors[1])).models, []);
      assert.equal(
        (await deviceTwo.createTask(input, actors[0])).task.id,
        created.task.id,
      );
      assert.equal(
        (await deviceTwo.getTask(own.task.id, actors[1])).task.id,
        own.task.id,
      );
      const newTask = {
        ...input,
        clientTaskId: randomUUID(),
        idempotencyKey: randomUUID(),
      };
      const unavailable = (error: unknown) =>
        (error as { apiCode?: string }).apiCode ===
        "OFFICIAL_MODEL_UNAVAILABLE";
      await assert.rejects(
        () => deviceTwo.createTask(newTask, actors[0]),
        unavailable,
      );
      assert.equal((await deviceOne.getBalance(actors[0])).available, 98);
      const enable = {
        providerRevisionId: providerId,
        publicName: archived.name,
        upstreamModelId: archived.upstreamModelId,
        parameterTemplate: archived.parameterTemplateSetting,
        capabilities: archived.capabilities,
        prices: archived.prices,
        status: "active" as const,
      };
      await assert.rejects(
        () => updateModel(modelId, enable, context),
        (error: unknown) =>
          error instanceof AdminAccessError &&
          error.code === "OFFICIAL_MODEL_ARCHIVED",
      );
      const restored = await adminModels.setModelArchived(
        modelId,
        false,
        context,
        archived.updatedAt,
      );
      assert.equal(restored.status, "disabled");
      assert.equal(restored.archivedAt, null);
      assert.deepEqual(
        await adminModels.setModelArchived(
          modelId,
          false,
          context,
          restored.updatedAt,
        ),
        restored,
      );
      await assert.rejects(
        () => deviceTwo.createTask(newTask, actors[0]),
        unavailable,
      );
      const audit = await pool.query(
        `SELECT action, before_json, after_json FROM ${adminSchema}.audit_events
         WHERE target_id=$1 ORDER BY created_at, action`,
        [modelId],
      );
      assert.deepEqual(audit.rows, [
        {
          action: "admin.official_model.archived",
          before_json: { status: "active", archived: false },
          after_json: { status: "disabled", archived: true },
        },
        {
          action: "admin.official_model.restored",
          before_json: { status: "disabled", archived: true },
          after_json: { status: "disabled", archived: false },
        },
      ]);
      await updateModel(modelId, enable, context);
      assert.equal(
        (await deviceTwo.listModels(actors[1])).models[0].id,
        modelId,
      );
      assert.equal(
        (await deviceTwo.cancelTask(created.task.id, actors[0])).balance
          .available,
        100,
      );
      await deviceOne.cancelTask(own.task.id, actors[1]);

      // Resolve only fixture hosts. All outbound fetches below are mocked.
      t.mock.method(dns, "lookup", async (host: string) => {
        assert.match(host, /^relay[12]\.invalid$/);
        return [{ address: "1.1.1.1", family: 4 }];
      });
      const relayId = randomUUID();
      await pool.query(
        `INSERT INTO official_provider_revisions (id,display_name,protocol,base_url,credential_envelope)
         VALUES ($1,'Relay','openai-compatible','https://relay1.invalid/gateway/v1',$2)`,
        [relayId, sealSecret({ apiKey: "fixture" }, keyring)],
      );
      const relayModel = {
        ...enable,
        providerRevisionId: relayId,
        publicName: "Relay image",
        upstreamModelId: "gemini-3-pro-image-preview",
        parameterTemplate: "generic" as const,
      };
      const relay = await adminModels.createModel(relayModel, context);
      assert.equal(relay.imageApiProtocolSetting, "auto");
      assert.equal(relay.imageApiProtocol, "gemini-generate-content");
      assert.doesNotMatch(
        JSON.stringify(await deviceOne.listModels(actors[0])),
        /imageApiProtocol|gemini-3-pro|relay1\.invalid/,
      );
      const makeTask = () => ({
        ...input,
        modelId: relay.id,
        quality: "auto" as const,
        background: "auto" as const,
        clientTaskId: randomUUID(),
        idempotencyKey: randomUUID(),
      });
      await assert.rejects(
        () =>
          deviceOne.createTask(
            {
              ...makeTask(),
              operationType: "edit",
              editAssetId: randomUUID(),
              maskAssetId: randomUUID(),
            },
            actors[0],
          ),
        unavailable,
      );
      assert.equal((await deviceTwo.getBalance(actors[0])).available, 100);
      await assert.rejects(
        () =>
          deviceOne.createTask(
            { ...makeTask(), operationType: "edit" },
            actors[0],
          ),
        { statusCode: 400, apiCode: "VALIDATION_FAILED" },
      );
      await assert.rejects(
        () =>
          deviceOne.createTask({ ...makeTask(), quality: "high" }, actors[0]),
        unavailable,
      );
      const nativeInput = makeTask();
      const native = await deviceOne.createTask(nativeInput, actors[0]);
      await updateModel(
        relay.id,
        { ...relayModel, imageApiProtocol: "openai-chat-completions" },
        context,
      );
      const unchanged = await updateModel(relay.id, relayModel, context);
      assert.equal(
        unchanged.imageApiProtocolSetting,
        "openai-chat-completions",
      );
      const chat = await deviceTwo.createTask(makeTask(), actors[0]);
      const failed = await deviceOne.createTask(makeTask(), actors[0]);
      const legacy = await updateModel(
        relay.id,
        { ...relayModel, imageApiProtocol: "openai-images" },
        context,
      );
      assert.equal(legacy.imageApiProtocol, "openai-images");

      // Change the relay while jobs are queued. The worker still uses the old key and endpoint.
      const revisionInput = {
        displayName: "Renamed relay",
        protocol: "openai-compatible" as const,
        baseUrl: "https://relay1.invalid/gateway/v1",
      };
      const newUrl = "https://relay2.invalid/new/v1";
      await assert.rejects(
        () =>
          adminModels.updateProvider(
            relayId,
            { ...revisionInput, baseUrl: newUrl },
            context,
          ),
        (error: unknown) =>
          error instanceof AdminAccessError &&
          error.code === "VALIDATION_FAILED",
      );
      await adminModels.setProviderEnabled(relayId, false, context);
      const renamed = await adminModels.updateProvider(
        relayId,
        revisionInput,
        context,
      );
      assert.notEqual(renamed.id, relayId);
      assert.equal(renamed.status, "disabled");
      assert.equal(renamed.imageModelCount, 1);
      const readKey = async (id: string) =>
        openSecret<{ apiKey: string }>(
          (
            await database.query(
              "SELECT credential_envelope FROM official_provider_revisions WHERE id=$1",
              [id],
            )
          ).rows[0].credential_envelope,
          keyring,
        ).apiKey;
      assert.equal(await readKey(renamed.id), "fixture");
      await assert.rejects(
        () =>
          adminModels.createModel(
            { ...relayModel, providerRevisionId: renamed.id },
            context,
          ),
        (error: unknown) =>
          error instanceof AdminAccessError &&
          error.code === "OFFICIAL_PROVIDER_DISABLED",
      );
      await assert.rejects(
        () => adminModels.updateProvider(relayId, revisionInput, context),
        (error: unknown) =>
          error instanceof AdminAccessError &&
          error.code === "RESOURCE_NOT_FOUND",
      );
      const rotated = await adminModels.updateProvider(
        renamed.id,
        { ...revisionInput, baseUrl: newUrl, apiKey: "rotated-fixture" },
        context,
      );
      assert.equal(await readKey(rotated.id), "rotated-fixture");
      assert.equal(
        (await adminModels.listModels(context)).items.find(
          (item) => item.id === relay.id,
        )?.providerRevisionId,
        rotated.id,
      );
      await adminModels.setProviderEnabled(rotated.id, true, context);
      const rebound = await updateModel(
        relay.id,
        { ...relayModel, providerRevisionId: providerId },
        context,
      );
      const imageBinding = {
        kind: "image" as const,
        expectedUpdatedAt: rebound.updatedAt,
        providerRevisionId: providerId,
      };
      const missing = (error: unknown) =>
        error instanceof AdminAccessError &&
        error.code === "RESOURCE_NOT_FOUND";
      await assert.rejects(
        () =>
          management("operator").deleteModel(relay.id, imageBinding, context),
        (error: unknown) =>
          error instanceof AdminAccessError &&
          error.code === "ADMIN_ACCESS_DENIED",
      );
      await assert.rejects(
        () =>
          adminModels.deleteModel(
            relay.id,
            { ...imageBinding, providerRevisionId: rotated.id },
            context,
          ),
        missing,
      );
      // A live and an archived model must both be removable even on a disabled provider.
      const extra = await adminModels.createModel(
        { ...relayModel, providerRevisionId: rotated.id },
        context,
      );
      const archivedExtra = await adminModels.setModelArchived(
        extra.id,
        true,
        context,
        extra.updatedAt,
      );
      const stale = (err: unknown) =>
        err instanceof AdminAccessError &&
        err.code === "OFFICIAL_MODEL_CONFLICT";
      await assert.rejects(
        () =>
          adminModels.setModelArchived(
            extra.id,
            false,
            context,
            extra.updatedAt,
          ),
        stale,
      );
      await assert.rejects(
        () =>
          adminModels.deleteModel(
            extra.id,
            {
              kind: "image",
              providerRevisionId: rotated.id,
              expectedUpdatedAt: extra.updatedAt,
            },
            context,
          ),
        stale,
      );
      await adminModels.setProviderEnabled(rotated.id, false, context);
      await assert.rejects(
        () => adminModels.deleteProvider(rotated.id, context),
        isProviderConflict,
      );
      await adminModels.deleteModel(
        extra.id,
        {
          kind: "image",
          providerRevisionId: rotated.id,
          expectedUpdatedAt: archivedExtra.updatedAt,
        },
        context,
      );
      await assert.rejects(
        () =>
          adminModels.setModelArchived(
            extra.id,
            false,
            context,
            archivedExtra.updatedAt,
          ),
        missing,
      );
      await adminModels.deleteProvider(rotated.id, context);
      await adminModels.deleteModel(relay.id, imageBinding, context);
      await assert.rejects(
        () => adminModels.deleteModel(relay.id, imageBinding, context),
        missing,
      );
      await assert.rejects(
        () => updateModel(relay.id, enable, context),
        missing,
      );
      assert.deepEqual(
        (await adminModels.listModels(context)).items.map((m) => m.id),
        [modelId],
      );
      assert.deepEqual(
        (await deviceTwo.listModels(actors[0])).models.map((m) => m.id),
        [modelId],
      );
      await assert.rejects(
        () => deviceTwo.createTask(makeTask(), actors[0]),
        unavailable,
      );
      assert.equal(
        (await deviceTwo.createTask(nativeInput, actors[0])).task.id,
        native.task.id,
      );
      const deletedAudit = await database.query(
        `SELECT target_id FROM ${adminSchema}.audit_events WHERE action='admin.official_model.deleted'`,
      );
      assert.deepEqual(
        deletedAudit.rows.map((row) => row.target_id).sort(),
        [extra.id, relay.id].sort(),
      );
      await assert.rejects(
        () => adminModels.testProvider(rotated.id, context),
        (error: unknown) =>
          error instanceof AdminAccessError &&
          error.code === "RESOURCE_NOT_FOUND",
      );
      await assert.rejects(
        () => adminModels.listProviderModels(rotated.id, context),
        (error: unknown) =>
          error instanceof AdminAccessError &&
          error.code === "RESOURCE_NOT_FOUND",
      );
      const chatOnly = await adminModels.createProvider(
        { ...revisionInput, apiKey: "text-fixture" },
        context,
      );
      await database.query(
        `INSERT INTO official_chat_models(provider_revision_id,public_name,upstream_model_id,price,status) VALUES($1,'chat','chat',1,'disabled')`,
        [chatOnly.id],
      );
      const nextChat = await adminModels.updateProvider(
        chatOnly.id,
        revisionInput,
        context,
      );
      assert.equal(nextChat.chatModelCount, 1);
      await assert.rejects(
        () => adminModels.deleteProvider(nextChat.id, context),
        isProviderConflict,
      );
      assert.equal(nextChat.linkedChatModels[0].name, "chat");
      await adminModels.deleteModel(
        nextChat.linkedChatModels[0].id,
        { kind: "chat", providerRevisionId: nextChat.id },
        context,
      );
      await adminModels.deleteProvider(nextChat.id, context);
      const visible = await adminModels.listProviders(context);
      assert.deepEqual(visible.items.map((p) => p.id).sort(), [providerId]);
      const providerAudit = await database.query(
        `SELECT action,before_json,after_json FROM ${adminSchema}.audit_events WHERE action LIKE 'admin.official_provider.%'`,
      );
      assert.ok(
        providerAudit.rows.some(
          (row) => row.action === "admin.official_provider.deleted",
        ),
      );
      assert.doesNotMatch(
        JSON.stringify([visible, providerAudit.rows]),
        /fixture|credential_envelope|apiKey/,
      );
      assert.doesNotMatch(JSON.stringify(providerAudit.rows), /gateway/);
      const png = (
        await sharp({
          create: {
            width: 2048,
            height: 1152,
            channels: 3,
            background: "#5678ab",
          },
        })
          .png()
          .toBuffer()
      ).toString("base64");
      const paths: string[] = [];
      const responses: Response[] = [];
      let nextPost: (() => Promise<Response>) | undefined;
      let downloads = 0;
      t.mock.method(
        globalThis,
        "fetch",
        async (url: URL, init: RequestInit) => {
          if (!init.method && url.pathname === "/result") {
            downloads++;
            return new Response(null, { status: 503 });
          }
          assert.equal(
            new Headers(init.headers).get("authorization"),
            "Bearer fixture",
          );
          assert.equal(init.redirect, "error");
          paths.push(url.pathname);
          if (nextPost) {
            const post = nextPost;
            nextPost = undefined;
            return post();
          }
          if (responses.length) return responses.shift()!;
          if (paths.length === 1)
            return Response.json({
              candidates: [
                {
                  content: {
                    parts: [
                      { inlineData: { mimeType: "image/png", data: png } },
                    ],
                  },
                },
              ],
            });
          if (paths.length === 2)
            return Response.json({
              choices: [
                {
                  message: {
                    images: [
                      { image_url: { url: `data:image/png;base64,${png}` } },
                    ],
                  },
                },
              ],
            });
          return Response.json({
            choices: [{ message: { content: "No image" } }],
          });
        },
      );
      const stored: Buffer[] = [];
      const worker = createOfficialGenerationWorker({
        pool: database,
        keyring,
        storage: {
          async getObjectBytes() {
            throw new Error("Unexpected input");
          },
          async putObject({ body }) {
            stored.push(body);
          },
          async deleteObject() {},
        },
      });
      for (const expected of [native, chat, failed]) {
        assert.equal(await worker.runOnce(), true);
        const result = await deviceTwo.getTask(expected.task.id, actors[0]);
        assert.equal(
          result.task.status,
          expected === failed ? "failed" : "succeeded",
        );
        assert.equal(Boolean(result.task.resultAssetId), expected !== failed);
      }
      assert.deepEqual(paths, [
        "/gateway/v1beta/models/gemini-3-pro-image-preview:generateContent",
        "/gateway/v1/chat/completions",
        "/gateway/v1/chat/completions",
      ]);
      assert.deepEqual(stored, [
        Buffer.from(png, "base64"),
        Buffer.from(png, "base64"),
      ]);
      const balance = await deviceTwo.getBalance(actors[0]);
      assert.equal(balance.available, 96);
      assert.equal(balance.reserved, 0);
      await assert.rejects(
        () => management("operator").listImageTasks({}, context),
        (error: unknown) =>
          error instanceof AdminAccessError &&
          error.code === "ADMIN_ACCESS_DENIED",
      );
      const routes = [];
      for (const name of ["First", "Second", "Third"]) {
        const providerRevisionId = randomUUID();
        await pool.query(
          `INSERT INTO official_provider_revisions (id,display_name,protocol,base_url,credential_envelope)
         VALUES ($1,$2,'openai-compatible',$3,$4)`,
          [
            providerRevisionId,
            name,
            `https://relay1.invalid/${name}/v1`,
            sealSecret({ apiKey: "fixture" }, keyring),
          ],
        );
        routes.push({
          providerRevisionId,
          upstreamModelId: "gpt-image-" + name,
          imageApiProtocol: "openai-images" as const,
          parameterTemplate: "auto" as const,
          enabled: true,
        });
      }
      const multi = {
        ...enable,
        providerRevisionId: routes[0].providerRevisionId,
        upstreamModelId: routes[0].upstreamModelId,
        imageApiProtocol: "openai-images" as const,
        fallbackChannels: routes.slice(1),
      };
      await assert.rejects(
        () =>
          updateModel(modelId, { ...multi, fallbackChannels: routes }, context),
        /重复/,
      );
      const saved = await updateModel(modelId, multi, context);
      assert.deepEqual(saved.fallbackChannels, multi.fallbackChannels);
      const toggled = await adminModels.updateModel(
        modelId,
        { expectedUpdatedAt: saved.updatedAt, status: "disabled" },
        context,
      );
      assert.deepEqual(toggled.fallbackChannels, multi.fallbackChannels);
      await assert.rejects(
        () =>
          adminModels.updateModel(
            modelId,
            { ...multi, expectedUpdatedAt: saved.updatedAt },
            context,
          ),
        (e: unknown) =>
          e instanceof AdminAccessError && e.code === "OFFICIAL_MODEL_CONFLICT",
      );
      await adminModels.updateModel(
        modelId,
        { expectedUpdatedAt: toggled.updatedAt, status: "active" },
        context,
      );
      await assert.rejects(
        () => adminModels.deleteProvider(routes[1].providerRevisionId, context),
        isProviderConflict,
      );
      const multiCatalog = await deviceTwo.listModels(actors[0]);
      assert.equal(multiCatalog.models.length, 1);
      assert.deepEqual(multiCatalog.models[0].optionsByResolution, {
        "1K": { qualityAndBackground: true, mask: true },
        "2K": { qualityAndBackground: true, mask: true },
        "4K": { qualityAndBackground: true, mask: true },
      });
      assert.doesNotMatch(
        JSON.stringify(multiCatalog),
        /First|Second|Third|fallbackChannels/,
      );
      const queue = async () => {
        const request = {
          ...input,
          clientTaskId: randomUUID(),
          idempotencyKey: randomUUID(),
        };
        const job = await deviceOne.createTask(request, actors[0]);
        assert.equal(
          (await deviceTwo.createTask(request, actors[0])).task.id,
          job.task.id,
        );
        return job.task.id;
      };
      const log = async (id: string) =>
        (await adminModels.listImageTasks({ keyword: id }, context)).items[0];
      const success = () => Response.json({ data: [{ b64_json: png }] });
      const limited = () =>
        Response.json(
          { error: { message: "secret fixture" } },
          { status: 429 },
        );
      const firstJob = await queue();
      await adminModels.setProviderEnabled(
        routes[0].providerRevisionId,
        false,
        context,
      );
      assert.equal((await deviceTwo.listModels(actors[0])).models.length, 1);
      await updateModel(
        modelId,
        { ...multi, fallbackChannels: [routes[2]] },
        context,
      );
      // Already queued work keeps its ordered route, even after disabling or removing bindings.
      responses.push(limited(), success());
      assert.equal(await worker.runOnce(), true);
      const firstLog = await log(firstJob);
      const pinned = await adminModels.listImageTasks(
        { page: 999, keyword: "23001", detailId: firstJob },
        context,
      );
      assert.equal(pinned.items.length, 0);
      assert.equal(pinned.detail?.id, firstJob);
      assert.ok((pinned.total ?? 0) > 0);
      assert.equal(firstLog.billingStatus, "captured");
      // The first channel failed but the task succeeded. Move this one task
      // into its own time bucket to check it contributes exactly one success.
      await pool.query(
        "UPDATE official_generation_tasks SET completed_at=now()-interval '90 minutes' WHERE id=$1",
        [firstJob],
      );
      const report = await deviceTwo.getModelHealth(actors[1]);
      assert.equal(report.models.length, 1);
      assert.equal(report.models[0].hours[22], 100);
      await assert.rejects(
        deviceTwo.getModelHealth({
          ...actors[0],
          workspaceId: actors[1].workspaceId,
        }),
        { statusCode: 404 },
      );
      await deviceTwo.updatePreferences({ enabled: false }, actors[1]);
      assert.deepEqual((await deviceTwo.getModelHealth(actors[1])).models, []);
      await deviceTwo.updatePreferences({ enabled: true }, actors[1]);
      assert.doesNotMatch(
        JSON.stringify(report),
        /First|Second|relay1|prompt|provider|official_a|user_id|task_id/,
      );
      assert.deepEqual(
        firstLog.attempts.map((a) => [
          a.providerName,
          a.status,
          a.httpStatus,
          a.reason,
        ]),
        [
          ["First", "failed", 429, "rate_limited"],
          ["Second", "succeeded", 200, null],
        ],
      );
      assert.doesNotMatch(
        JSON.stringify(firstLog),
        /secret|fixture|小猫|credential|prompt|upstreamModelId|gpt-image-First|gateway|relay1\.invalid/,
      );
      assert.equal(
        (
          await adminModels.listImageTasks(
            { keyword: "Second", status: "succeeded", withFailures: true },
            context,
          )
        ).total,
        1,
      );
      const disabled = await queue();
      responses.push(success());
      await worker.runOnce();
      assert.deepEqual(
        (await log(disabled)).attempts.map((a) => a.priority),
        [2],
      );
      await adminModels.setProviderEnabled(
        routes[0].providerRevisionId,
        true,
        context,
      );
      await updateModel(modelId, multi, context);
      const rejected = await queue();
      responses.push(
        Response.json(
          { error: { code: "content_policy_violation" } },
          { status: 400 },
        ),
      );
      await worker.runOnce();
      assert.deepEqual(
        (await log(rejected)).attempts.map((a) => a.reason),
        ["safety"],
      );
      const allFailed = await queue();
      responses.push(
        limited(),
        Response.json({ data: [] }),
        Response.json({}, { status: 503 }),
      );
      await worker.runOnce();
      const failedLog = await log(allFailed);
      assert.deepEqual(
        failedLog.attempts.map((a) => a.reason),
        ["rate_limited", "invalid_response", "upstream"],
      );
      assert.equal(failedLog.billingStatus, "released");
      const thirdFailure = await queue();
      responses.push(
        Response.json(
          {
            task_id: "rejected",
            status: "failed",
            error: { code: "insufficient_quota" },
          },
          { status: 202 },
        ),
        success(),
      );
      await worker.runOnce();
      const recovered = await log(thirdFailure);
      assert.deepEqual(
        recovered.attempts.map((a) => [a.httpStatus, a.reason]),
        [
          [202, "quota"],
          [200, null],
        ],
      );
      assert.equal(recovered.billingStatus, "captured");
      const cooling = await queue();
      responses.push(success());
      await worker.runOnce();
      assert.deepEqual(
        (await log(cooling)).attempts.map((a) => [a.status, a.reason]),
        [
          ["skipped", "cooldown"],
          ["succeeded", null],
        ],
      );
      assert.equal((await deviceOne.getBalance(actors[0])).available, 88);
      assert.equal((await deviceOne.getBalance(actors[0])).reserved, 0);
      assert.equal(responses.length, 0);
      const ledger = await database.query(
        `SELECT entry_type FROM credit_ledger_entries WHERE reference_id=$1 ORDER BY entry_type`,
        [firstJob],
      );
      assert.deepEqual(
        ledger.rows.map((r) => r.entry_type),
        ["generation_capture", "generation_reserve"],
      );
      assert.doesNotMatch(
        JSON.stringify(await deviceTwo.getTask(firstJob, actors[0])),
        /First|Second|attempts/,
      );
      const storageJob = await queue();
      let uploads = 0;
      const brokenStorage = createOfficialGenerationWorker({
        pool: database,
        keyring,
        storage: {
          async getObjectBytes() {
            throw new Error("unexpected");
          },
          async putObject() {
            uploads++;
            throw new Error("failed");
          },
          async deleteObject() {},
        },
      });
      responses.push(success());
      await brokenStorage.runOnce();
      const storageLog = await log(storageJob);
      assert.equal(uploads, 2);
      assert.equal(storageLog.failureCategory, "asset_upload");
      assert.equal(storageLog.billingStatus, "released");
      assert.deepEqual(
        storageLog.attempts.map((a) => a.status),
        ["skipped", "succeeded"],
      );
      assert.equal((await deviceOne.getBalance(actors[0])).available, 88);
      assert.equal((await deviceOne.getBalance(actors[1])).available, 100);

      // Only the first route is cooling. An all-cooled selection must never
      // reserve an additional credit, even if a client still has a stale catalog.
      await updateModel(modelId, { ...multi, fallbackChannels: [] }, context);
      const ledgerCount = async () =>
        (await database.query("SELECT count(*) FROM credit_ledger_entries"))
          .rows[0].count;
      const beforeReject = await ledgerCount();
      assert.equal((await deviceOne.listModels(actors[0])).models.length, 0);
      await assert.rejects(queue, unavailable);
      assert.equal(await ledgerCount(), beforeReject);
      const configured = {
        ...multi,
        upstreamModelId: "gpt-image-new",
        prices: { ...multi.prices, "4K": null },
        fallbackChannels: [
          {
            ...routes[1],
            imageApiProtocol: "openai-chat-completions" as const,
          },
          routes[2],
        ],
      };
      const updated = await updateModel(modelId, configured, context);
      assert.equal(updated.prices["4K"], null);
      await assert.rejects(
        () =>
          deviceOne.createTask(
            {
              ...input,
              resolution: "4K",
              clientTaskId: randomUUID(),
              idempotencyKey: randomUUID(),
            },
            actors[0],
          ),
        unavailable,
      );
      const faultWorker = (
        query: (sql: string, args?: unknown[]) => Promise<unknown>,
      ) =>
        createOfficialGenerationWorker({
          pool: {
            connect: database.connect.bind(database),
            query,
          } as unknown as DbPool,
          keyring,
          storage: {
            getObjectBytes: async () => Buffer.alloc(0),
            async putObject({ body }) {
              stored.push(body);
            },
            async deleteObject() {},
          },
        });
      const badImage = await queue();
      responses.push(
        Response.json({ data: [{ b64_json: "/9g=" }] }),
        success(),
      );
      const beforeBad = stored.length;
      let logFailures = 0;
      const loggerFailure = faultWorker(async (sql, args) => {
        if (
          sql.includes("UPDATE official_image_attempts SET") &&
          logFailures < 2
        ) {
          logFailures++;
          throw new Error("temporary metadata outage");
        }
        return database.query(sql, args);
      });
      await loggerFailure.runOnce();
      const repaired = await log(badImage);
      assert.equal(repaired.billingStatus, "captured");
      assert.deepEqual(
        repaired.attempts.map((a) => [a.priority, a.reason, a.status]),
        [
          [1, "invalid_response", "failed"],
          [3, null, "succeeded"],
        ],
      );
      assert.equal(logFailures, 2);
      assert.equal(stored.length, beforeBad + 1);
      assert.deepEqual(stored.at(-1), Buffer.from(png, "base64"));
      assert.equal(
        (await adminModels.listImageTasks({ skipTotal: true }, context)).total,
        null,
      );
      for (const reason of ["timeout", "download"]) {
        const job = await queue();
        const before = paths.length;
        if (reason === "timeout")
          nextPost = async () => {
            throw new DOMException("relay timeout", "TimeoutError");
          };
        else
          responses.push(
            Response.json({ data: [{ url: "https://relay1.invalid/result" }] }),
          );
        await worker.runOnce();
        const item = await log(job);
        assert.equal(paths.length, before + 1);
        assert.equal(item.billingStatus, "released");
        assert.deepEqual(
          item.attempts.map((a) => a.reason),
          [reason],
        );
      }
      assert.equal(downloads, 2);

      // Overlap two independent jobs and a duplicate reservation. stop must
      // drain the pending paid result before the storage and pool can close.
      const req = {
        ...input,
        clientTaskId: randomUUID(),
        idempotencyKey: randomUUID(),
      };
      const [one, two] = await Promise.all([
        deviceOne.createTask(req, actors[0]),
        deviceTwo.createTask(req, actors[0]),
      ]);
      assert.equal(one.task.id, two.task.id);
      await assert.rejects(
        () =>
          deviceOne.createTask(
            { ...req, idempotencyKey: randomUUID() },
            actors[0],
          ),
        { statusCode: 409 },
      );
      const other = await queue();
      let entered!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      let resume!: (res: Response) => void;
      const slow = new Promise<Response>((resolve) => {
        resume = resolve;
      });
      nextPost = async () => {
        entered();
        return slow;
      };
      const pending = worker.runOnce();
      await Promise.race([
        started,
        pending.then(() => {
          throw new Error("No request started");
        }),
      ]);
      responses.push(success());
      assert.equal(await worker.runOnce(), true);
      assert.equal((await log(other)).billingStatus, "captured");
      let stopped = false;
      const drain = worker.stop().then(() => {
        stopped = true;
      });
      assert.equal(await worker.runOnce(), false);
      assert.equal(stopped, false);
      resume(success());
      await Promise.all([drain, pending]);
      assert.equal((await log(one.task.id)).billingStatus, "captured");
      await assert.rejects(
        () =>
          deviceOne.createTask(
            { ...req, prompt: "changed after capture" },
            actors[0],
          ),
        { statusCode: 409 },
      );
      assert.equal((await deviceOne.getBalance(actors[0])).reserved, 0);

      const legacyId = await queue();
      await database.query(
        "UPDATE official_generation_tasks SET request_envelope=$2,request_fingerprint=NULL WHERE id=$1",
        [
          legacyId,
          sealSecret({ ...req, parameterTemplate: "generic" }, keyring),
        ],
      );
      const beforeLegacy = paths.length;
      let beginFailures = 0;
      responses.push(success());
      await faultWorker(async (sql, args) => {
        if (
          sql.includes("INSERT INTO official_image_attempts") &&
          beginFailures === 0
        ) {
          beginFailures++;
          await database.query(sql, args);
          throw new Error("attempt start acknowledgement lost");
        }
        if (sql.includes("UPDATE official_image_attempts SET"))
          throw new Error("missing log");
        return database.query(sql, args);
      }).runOnce();
      assert.equal(paths.length, beforeLegacy + 1);
      assert.equal(beginFailures, 1);
      assert.equal((await log(legacyId)).billingStatus, "captured");
      await database.query(
        "UPDATE official_generation_tasks SET completed_at=now()-interval '2 minutes' WHERE id=$1",
        [legacyId],
      );
      await faultWorker((sql, args) => database.query(sql, args)).runOnce();
      assert.equal((await log(legacyId)).attempts[0].status, "succeeded");

      const stuckTask = await queue();
      let uploading!: () => void;
      const uploadingStarted = new Promise<void>((resolve) => {
        uploading = resolve;
      });
      const stalled = createOfficialGenerationWorker({
        pool: database,
        keyring,
        storage: {
          getObjectBytes: async () => Buffer.alloc(0),
          async putObject() {
            uploading();
            return new Promise<void>(() => {});
          },
          async deleteObject() {},
        },
      });
      responses.push(success());
      const stuck = stalled.runOnce();
      await Promise.race([
        uploadingStarted,
        stuck.then(() => {
          throw new Error("upload did not start");
        }),
      ]);
      await stalled.stop(1);
      await stuck;
      assert.equal((await log(stuckTask)).billingStatus, "released");

      // Another process claimed a previously queued task before the disabled
      // service could refund it. Recheck its status under the settlement lock.
      const raceTask = await queue();
      await database.query(
        "UPDATE site_config_publications SET config_json='{}'",
      );
      const raceWorker = faultWorker(async (sql, args) => {
        const rows = await database.query(sql, args);
        if (sql.includes("WHERE status='queued'"))
          await database.query(
            "UPDATE official_generation_tasks SET status='running',claimed_at=now() WHERE id=$1",
            [raceTask],
          );
        return rows;
      });
      await raceWorker.runOnce();
      assert.equal((await log(raceTask)).billingStatus, "reserved");
      await database.query(
        "UPDATE official_generation_tasks SET claimed_at=now()-interval '31 minutes' WHERE id=$1",
        [raceTask],
      );
      await faultWorker((sql, args) => database.query(sql, args)).runOnce();
      assert.equal((await log(raceTask)).billingStatus, "released");
      assert.equal((await deviceOne.getBalance(actors[0])).reserved, 0);
    } finally {
      await pool?.end();
      await admin
        .query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
        .catch(() => undefined);
      await admin
        .query(`DROP SCHEMA IF EXISTS "${schema}_admin" CASCADE`)
        .catch(() => undefined);
      await admin.end().catch(() => undefined);
    }
  },
);
