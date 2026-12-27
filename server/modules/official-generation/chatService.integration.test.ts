import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import pg from "pg";
import { isolateCurrentSchemaSql } from "../../dist/db/schemaBaseline.js";
import { loadDotEnv } from "../../dist/env/loadDotEnv.js";
import { createPostgresOfficialGenerationService } from "../../dist/modules/official-generation/service.js";
import {
  createOfficialGenerationKeyring,
  sealSecret,
} from "../../dist/modules/official-generation/crypto.js";

import { createPostgresOfficialChatService } from "../../dist/modules/official-generation/chatService.js";
loadDotEnv();
const databaseUrl =
  process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

test(
  "official chat settles once, isolates accounts and devices, and never stores conversation content",
  { skip: databaseUrl ? false : "DATABASE_URL is not configured" },
  async () => {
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
        max: 8,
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
        `INSERT INTO official_provider_revisions(id,display_name,protocol,base_url,credential_envelope) VALUES($1,'Chat provider','openai-compatible','https://provider.example/v1',$2)`,
        [providerId, sealSecret({ apiKey: "test-only-key" }, keyring)],
      );
      await pool.query(
        `INSERT INTO official_chat_models(id,provider_revision_id,public_name,upstream_model_id,price,status,supports_vision) VALUES($1,$2,'Public chat','private-model',3,'active',true)`,
        [modelId, providerId],
      );
      const generationService = createPostgresOfficialGenerationService(pool, {
        keyring,
        redemptionCodePepper: "test-pepper",
      });
      let calls = 0;
      let mode: "success" | "failure" | "partial" = "success";
      const options = {
        keyring,
        generationService,
        storage: {
          async getObjectBytes() {
            return new Uint8Array();
          },
        },
        resolveProvider: async () => [{ address: "1.1.1.1", family: 4 }],
        fetchProvider: async () => {
          calls++;
          if (mode === "failure") return new Response("error", { status: 503 });
          return new Response(
            `data: ${JSON.stringify({ choices: [{ delta: { content: "private answer" } }] })}\n\n` +
              (mode === "success" ? "data: [DONE]\n\n" : ""),
            { headers: { "content-type": "text/event-stream" } },
          );
        },
      };
      const deviceOne = createPostgresOfficialChatService(pool, options);
      const deviceTwo = createPostgresOfficialChatService(pool, options);
      const input = () => ({
        id: randomUUID(),
        projectId: projects[0],
        modelId,
        expectedPrice: 3,
      });
      await pool.query(
        "UPDATE official_provider_revisions SET status='disabled' WHERE id=$1",
        [providerId],
      );
      assert.deepEqual((await deviceOne.listModels(actors[0])).models, []);
      await assert.rejects(
        () => deviceTwo.create(input(), actors[0]),
        (error: unknown) =>
          (error as { apiCode: string }).apiCode ===
          "OFFICIAL_MODEL_UNAVAILABLE",
      );
      assert.equal(
        (await generationService.getBalance(actors[0])).available,
        100,
      );
      await pool.query(
        "UPDATE official_provider_revisions SET status='active' WHERE id=$1",
        [providerId],
      );
      const first = input();
      const copies = await Promise.all([
        deviceOne.create(first, actors[0]),
        deviceTwo.create(first, actors[0]),
      ]);
      assert.equal(copies[0].request.id, copies[1].request.id);
      assert.equal(
        (await generationService.getBalance(actors[0])).available,
        97,
      );
      assert.equal((await deviceOne.listModels(actors[0])).models[0].price, 3);
      assert.doesNotMatch(
        JSON.stringify(await deviceOne.listModels(actors[0])),
        /private-model|provider.example|upstream/,
      );
      await assert.rejects(
        () => deviceTwo.get(first.id, actors[1]),
        (error: unknown) =>
          (error as { statusCode: number }).statusCode === 404,
      );
      await assert.rejects(() => deviceTwo.create(input(), actors[1]));
      await assert.rejects(() =>
        deviceOne.create({ ...input(), expectedPrice: 4 }, actors[0]),
      );
      await deviceOne.stream(
        first.id,
        [{ role: "user", text: "private prompt" }],
        actors[0],
        new AbortController().signal,
        async () => {},
      );
      assert.equal(
        (await deviceTwo.get(first.id, actors[0])).request.billingStatus,
        "captured",
      );
      await deviceTwo.cancel(first.id, actors[0]);
      await assert.rejects(() =>
        deviceTwo.stream(
          first.id,
          [{ role: "user", text: "retry" }],
          actors[0],
          new AbortController().signal,
          async () => {},
        ),
      );
      assert.equal(calls, 1);
      assert.equal(
        (await generationService.getBalance(actors[0])).available,
        97,
      );
      for (const failure of ["failure", "partial"] as const) {
        mode = failure;
        const request = input();
        await deviceOne.create(request, actors[0]);
        await deviceOne.stream(
          request.id,
          [{ role: "user", text: "private prompt" }],
          actors[0],
          new AbortController().signal,
          async () => {},
        );
        assert.equal(
          (await deviceTwo.get(request.id, actors[0])).request.billingStatus,
          "released",
        );
      }
      mode = "success";
      const canceled = input();
      await deviceOne.create(canceled, actors[0]);
      await deviceOne.stream(
        canceled.id,
        [{ role: "user", text: "stop me" }],
        actors[0],
        new AbortController().signal,
        async (event) => {
          if (event.type === "delta")
            await Promise.all([
              deviceTwo.cancel(canceled.id, actors[0]),
              deviceTwo.cancel(canceled.id, actors[0]),
            ]);
        },
      );
      assert.equal(
        (await deviceOne.get(canceled.id, actors[0])).request.billingStatus,
        "captured",
      );
      const noOutput = input();
      await deviceOne.create(noOutput, actors[0]);
      await Promise.all([
        deviceOne.cancel(noOutput.id, actors[0]),
        deviceTwo.cancel(noOutput.id, actors[0]),
      ]);
      assert.equal(
        (await deviceOne.get(noOutput.id, actors[0])).request.billingStatus,
        "released",
      );
      const expired = input();
      await deviceOne.create(expired, actors[0]);
      assert.deepEqual(
        (await generationService.getModelHealth(actors[1])).models,
        [],
        "deferred chat models must not appear in the public status report",
      );
      await pool.query(
        "UPDATE official_chat_requests SET expires_at=now()-interval '1 second' WHERE id=$1",
        [expired.id],
      );
      await Promise.all([deviceOne.expire(), deviceTwo.expire()]);
      assert.equal(
        (await deviceOne.get(expired.id, actors[0])).request.billingStatus,
        "released",
      );
      const unauthorizedImage = input();
      await deviceOne.create(unauthorizedImage, actors[0]);
      const before = calls;
      await deviceOne.stream(
        unauthorizedImage.id,
        [{ role: "user", text: "look", imageAssetIds: [randomUUID()] }],
        actors[0],
        new AbortController().signal,
        async () => {},
      );
      assert.equal(calls, before);
      assert.equal(
        (await deviceOne.get(unauthorizedImage.id, actors[0])).request
          .billingStatus,
        "released",
      );
      assert.equal(
        (await generationService.getBalance(actors[0])).available,
        94,
      );
      assert.equal((await generationService.getBalance(actors[0])).reserved, 0);
      assert.equal(
        (await generationService.getBalance(actors[1])).available,
        100,
      );
      const rows = await pool.query("SELECT * FROM official_chat_requests");
      assert.doesNotMatch(
        JSON.stringify(rows.rows),
        /private prompt|private answer|test-only-key/,
      );
      const duplicates = await pool.query(
        "SELECT reference_id,entry_type,count(*) FROM credit_ledger_entries WHERE reference_type='official_chat' GROUP BY reference_id,entry_type HAVING count(*)>1",
      );
      assert.equal(duplicates.rowCount, 0);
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
