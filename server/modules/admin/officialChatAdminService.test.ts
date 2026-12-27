import assert from "node:assert/strict";
import test from "node:test";
import { createPostgresAdminOfficialChatService } from "./officialChatAdminService.ts";
import type { AdminService } from "./service.ts";
import type { DbPool } from "../../db/postgres.ts";
import type { AdminRequestContext } from "./types.ts";
const input = {
  providerRevisionId: "123e4567-e89b-42d3-a456-426614174000",
  publicName: "Chat",
  upstreamModelId: "private",
  supportsVision: false,
  contextCharacters: 32000,
  maxOutputTokens: 4096,
  price: 1,
  status: "disabled" as const,
};
const context = { requestId: "test" } as AdminRequestContext;
test("chat model administration checks permission before accessing model data", async () => {
  let queried = false;
  const pool = {
    query: async () => {
      queried = true;
      throw new Error("must not query");
    },
  } as unknown as DbPool;
  const service = createPostgresAdminOfficialChatService(pool, {
    auditSecret: "test",
    adminService: {
      requirePermission: async () => {
        throw new Error("denied");
      },
    } as unknown as AdminService,
  });
  await assert.rejects(() => service.list(context), /denied/);
  await assert.rejects(() => service.save(null, input, context), /denied/);
  assert.equal(queried, false);
});
test("chat administration validates capabilities, identifiers, prices and unexpected fields", async () => {
  let queried = false;
  const pool = {
    query: async () => {
      queried = true;
      throw new Error("must not query");
    },
  } as unknown as DbPool;
  const service = createPostgresAdminOfficialChatService(pool, {
    auditSecret: "test",
    adminService: {
      requirePermission: async () => ({}),
    } as unknown as AdminService,
  });
  for (const patch of [
    { providerRevisionId: "not-a-uuid" },
    { price: 0 },
    { maxOutputTokens: 99999 },
    { contextCharacters: 999 },
    { publicName: "  " },
    { apiKey: "disallowed" },
  ]) {
    await assert.rejects(
      () => service.save(null, { ...input, ...patch }, context),
      (error: unknown) => (error as { statusCode: number }).statusCode === 400,
    );
  }
  assert.equal(queried, false);
});
