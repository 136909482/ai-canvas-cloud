import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import type {
  AdminAssetCleanupService,
  AdminDashboardService,
  AdminObjectStorageConfigService,
  AdminService,
  AdminSiteConfigService,
  AdminSmtpConfigService,
  AdminUserOperationsService,
  AdminOfficialGenerationService,
  SystemUpdateService,
} from "@ai-canvas-cloud/server/modules/admin";
import type { AdminAnnouncementService } from "@ai-canvas-cloud/server/modules/announcements";
import type { AdminCommunityModerationService } from "@ai-canvas-cloud/server/modules/community";
import { ADMIN_ROUTE_INVENTORY } from "../routeInventory.ts";
import { closeAdminApiServer } from "../serverLifecycle.ts";
import { createFastifyAdminApiServer } from "./server.ts";

const config = {
  env: "development",
  host: "127.0.0.1",
  port: 8788,
  logLevel: "error" as const,
  shutdownTimeoutMs: 1_000,
  trustProxy: false,
  staticSiteRoot: undefined,
  databaseUrl: "postgres://admin_role@localhost/cloud",
  betterAuthUrl: "http://127.0.0.1:8788",
  betterAuthSecret: "admin-fastify-secret-that-is-long-enough",
  webPublicUrl: "http://localhost:5174",
  allowedOrigins: ["http://localhost:5174"],
  objectStorageEnvironmentFallback: true,
  s3Endpoint: "http://localhost:9000",
  s3PublicEndpoint: "http://localhost:9000",
  s3PublicOrigin: "http://localhost:9000",
  s3ForcePathStyle: true,
  s3Bucket: "test",
  s3Region: "us-east-1",
  s3AccessKeyId: "test",
  s3SecretAccessKey: "test",
  objectStorageCredentialActiveKeyVersion: 1,
  assetMaintenanceApiUrl: "http://127.0.0.1:8787",
  assetMaintenanceToken: "asset-maintenance-token-for-tests-123456",
  smtpCredentialActiveKeyVersion: 1,
};

const logger = { debug() {}, info() {}, warn() {}, error() {} };

function serviceProxy<T extends object>(
  overrides: Record<string, unknown> = {},
) {
  return new Proxy(overrides, {
    get(target, property) {
      if (typeof property !== "string") return undefined;
      if (property in target) return target[property];
      return async () => ({ ok: true });
    },
  }) as T;
}

const adminService = serviceProxy<AdminService>({
  createLoginCaptcha: async () => ({ challengeId: "challenge", image: "data" }),
  login: async () => ({ response: { ok: true }, setCookieHeaders: [] }),
  changePassword: async () => ({
    response: { ok: true },
    setCookieHeaders: [],
  }),
  logout: async () => ({ response: { ok: true }, setCookieHeaders: [] }),
});

const systemUpdateService = serviceProxy<SystemUpdateService>({
  getStatus: async () => ({
    enabled: true,
    state: "idle",
    updateAvailable: true,
    currentDigest: `sha256:${"1".repeat(64)}`,
    latestDigest: `sha256:${"2".repeat(64)}`,
    requestId: null,
    startedAt: null,
    finishedAt: null,
    message: null,
    checkedAt: new Date().toISOString(),
  }),
  history: async () => ({ items: [] }),
  requestUpdate: async () => ({
    accepted: true,
    requestId: "00000000-0000-4000-8000-000000000001",
    state: "queued",
  }),
});

function request(
  port: number,
  options: {
    path: string;
    method?: string;
    origin?: string;
    cookie?: string;
    csrf?: string;
    body?: unknown;
  },
) {
  return new Promise<{
    status: number;
    text: string;
    headers: http.IncomingHttpHeaders;
  }>((resolve, reject) => {
    const body =
      options.body === undefined ? undefined : JSON.stringify(options.body);
    const headers: Record<string, string> = { accept: "application/json" };
    if (options.origin) headers.origin = options.origin;
    if (options.cookie) headers.cookie = options.cookie;
    if (options.csrf) headers["x-csrf-token"] = options.csrf;
    if (body) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(Buffer.byteLength(body));
    }
    const outgoing = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: options.path,
        method: options.method ?? "GET",
        headers,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            text: Buffer.concat(chunks).toString("utf8"),
            headers: response.headers,
          }),
        );
      },
    );
    outgoing.on("error", reject);
    if (body) outgoing.write(body);
    outgoing.end();
  });
}

function concretePath(path: string) {
  return path
    .replace(":id", "123e4567-e89b-42d3-a456-426614174000")
    .replace(":userId", "user_123")
    .replace(":assetId", "123e4567-e89b-42d3-a456-426614174000")
    .replace(":announcementId", "123e4567-e89b-42d3-a456-426614174001")
    .replace(":postId", "123e4567-e89b-42d3-a456-426614174002")
    .replace(":reportId", "123e4567-e89b-42d3-a456-426614174003");
}

function bodyFor(path: string) {
  if (path.endsWith("/official-models/:id/delete"))
    return {
      providerRevisionId: "123e4567-e89b-42d3-a456-426614174001",
      kind: "image",
      expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
    };
  if (/\/official-providers(?:\/:id)?$/.test(path))
    return {
      displayName: "Test provider",
      protocol: "openai-compatible",
      baseUrl: "https://example.com/v1",
      apiKey: "test-only",
    };
  if (/^\/admin\/v1\/official-models\/[^/]+\/(archive|restore)$/.test(path))
    return { expectedUpdatedAt: "2026-01-01T00:00:00.000Z" };
  if (/\/official-models(?:\/|$)/.test(path))
    return {
      providerRevisionId: "123e4567-e89b-42d3-a456-426614174000",
      ...(path.endsWith("/:id")
        ? { expectedUpdatedAt: "2026-01-01T00:00:00.000Z" }
        : {}),
      publicName: "Test image model",
      upstreamModelId: "test-image",
      parameterTemplate: "nano-banana",
      capabilities: { generate: true, edit: true, references: true },
      prices: { "1K": 1, "2K": 2, "4K": 4 },
      status: "active",
    };
  if (path.endsWith("/auth/login"))
    return { username: "admin", password: "password" };
  if (path.endsWith("/auth/username")) return { username: "admin" };
  if (path.endsWith("/auth/password")) {
    return { currentPassword: "old-password", newPassword: "new-password" };
  }
  if (path.endsWith("/auth/login-security")) return { captchaEnabled: true };
  return {};
}

async function listen(
  options: { env?: string } = {},
  officialGenerationService = serviceProxy<AdminOfficialGenerationService>(),
) {
  const serverOptions = {
    config: { ...config, ...options },
    adminService,
    dashboardService: serviceProxy<AdminDashboardService>(),
    siteConfigService: serviceProxy<AdminSiteConfigService>(),
    smtpConfigService: serviceProxy<AdminSmtpConfigService>(),
    objectStorageConfigService: serviceProxy<AdminObjectStorageConfigService>(),
    assetCleanupService: serviceProxy<AdminAssetCleanupService>(),
    userOperationsService: serviceProxy<AdminUserOperationsService>(),
    announcementService: serviceProxy<AdminAnnouncementService>(),
    communityModerationService: serviceProxy<AdminCommunityModerationService>(),
    systemUpdateService,
    officialGenerationService,
    logger,
    readinessChecks: {
      postgres: async () => ({ ok: true, latencyMs: 1 }),
      objectStorage: async () => ({ ok: true, latencyMs: 1 }),
    },
  };
  const server = await createFastifyAdminApiServer(serverOptions);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address === "object");
  return { server, port: address.port };
}

test("Admin Fastify registers and serves the complete route inventory", async () => {
  const { server, port } = await listen();
  try {
    const csrfResponse = await request(port, { path: "/admin/v1/auth/csrf" });
    assert.equal(csrfResponse.status, 200);
    const csrf = JSON.parse(csrfResponse.text).token as string;
    const cookie = csrfResponse.headers["set-cookie"]?.[0]?.split(";")[0];
    assert(cookie);

    for (const route of ADMIN_ROUTE_INVENTORY) {
      const response = await request(port, {
        path: concretePath(route.path),
        method: route.method,
        ...(route.method === "POST"
          ? {
              origin: "http://localhost:5174",
              cookie,
              csrf,
              body: bodyFor(route.path),
            }
          : {}),
      });
      assert.equal(
        response.status,
        route.operationId === "createAdminSiteAsset" ||
          route.operationId === "createAdminAnnouncementDraft" ||
          route.operationId === "createAdminOfficialProvider" ||
          route.operationId === "createAdminOfficialModel" ||
          route.operationId === "createAdminRedemptionBatch"
          ? 201
          : route.operationId === "requestAdminSystemUpdate" ||
              route.operationId === "rollbackAdminSystemUpdate"
            ? 202
            : 200,
        `${route.method} ${route.path}: ${response.text}`,
      );
      assert.equal(typeof response.headers["x-request-id"], "string");
    }
  } finally {
    await closeAdminApiServer(server, 1_000);
  }
});

test("Admin provider changes require CSRF, a valid id and explicit lifecycle actions", async () => {
  const actions: string[] = [];
  const { server, port } = await listen(
    {},
    serviceProxy<AdminOfficialGenerationService>({
      async setProviderEnabled(id, enabled) {
        actions.push(`${id}/${enabled ? "enable" : "disable"}`);
        return { id, status: enabled ? "active" : "disabled" } as Awaited<
          ReturnType<AdminOfficialGenerationService["setProviderEnabled"]>
        >;
      },
      async deleteModel(id, input) {
        actions.push(`${id}/${input.kind}/${input.providerRevisionId}`);
        return { ok: true };
      },
      async deleteProvider(id) {
        actions.push(`${id}/delete`);
        return { ok: true };
      },
    }),
  );
  try {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    const path = `/admin/v1/official-providers/${id}`;
    const options = {
      method: "POST",
      origin: "http://localhost:5174",
      body: {},
    };
    const token = await request(port, { path: "/admin/v1/auth/csrf" });
    const authorized = {
      ...options,
      csrf: JSON.parse(token.text).token,
      cookie: token.headers["set-cookie"]?.[0]?.split(";")[0],
    };
    for (const action of ["disable", "enable", "delete"]) {
      assert.equal(
        (await request(port, { ...options, path: `${path}/${action}` })).status,
        403,
      );
      assert.equal(
        (await request(port, { ...authorized, path: `${path}/${action}` }))
          .status,
        200,
      );
    }
    assert.deepEqual(actions, [
      `${id}/disable`,
      `${id}/enable`,
      `${id}/delete`,
    ]);
    const deletion = `/admin/v1/official-models/${id}/delete`;
    const binding = {
      kind: "image",
      expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
      providerRevisionId: "123e4567-e89b-42d3-a456-426614174001",
    };
    assert.equal(
      (await request(port, { ...options, path: deletion, body: binding }))
        .status,
      403,
    );
    for (const invalid of [
      {},
      { ...binding, kind: "arbitrary" },
      { ...binding, providerRevisionId: "invalid" },
    ])
      assert.equal(
        (await request(port, { ...authorized, path: deletion, body: invalid }))
          .status,
        400,
      );
    assert.equal(
      (await request(port, { ...authorized, path: deletion, body: binding }))
        .status,
      200,
    );
    assert.equal(actions.at(-1), `${id}/image/${binding.providerRevisionId}`);
    assert.equal(
      (
        await request(port, {
          ...authorized,
          path: "/admin/v1/official-providers/invalid/delete",
        })
      ).status,
      400,
    );
    const body = {
      displayName: "Relay",
      baseUrl: "https://example.test/v1",
      protocol: "openai-compatible",
    };
    assert.equal(
      (await request(port, { ...authorized, path, body })).status,
      200,
    );
    assert.equal(
      (
        await request(port, {
          ...authorized,
          path: "/admin/v1/official-providers",
          body,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await request(port, {
          ...authorized,
          path,
          body: { ...body, apiKey: "" },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await request(port, {
          ...authorized,
          path,
          body: { ...body, protocol: "invalid" },
        })
      ).status,
      400,
    );
  } finally {
    await closeAdminApiServer(server, 1000);
  }
});

test("Admin official model archive actions require CSRF and dispatch by action", async () => {
  const calls: [string, boolean][] = [];
  const { server, port } = await listen(
    {},
    serviceProxy<AdminOfficialGenerationService>({
      async setModelArchived(id, archived) {
        calls.push([id, archived]);
        return {
          id,
          status: "disabled",
          archivedAt: archived ? new Date().toISOString() : null,
        } as Awaited<
          ReturnType<AdminOfficialGenerationService["setModelArchived"]>
        >;
      },
    }),
  );
  try {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    const path = `/admin/v1/official-models/${id}`;
    const options = {
      method: "POST",
      origin: "http://localhost:5174",
      body: { expectedUpdatedAt: "2026-01-01T00:00:00.000Z" },
    };
    assert.equal(
      (await request(port, { ...options, path: `${path}/archive` })).status,
      403,
    );
    const csrfResponse = await request(port, { path: "/admin/v1/auth/csrf" });
    const csrf = JSON.parse(csrfResponse.text).token as string;
    const cookie = csrfResponse.headers["set-cookie"]?.[0]?.split(";")[0];
    assert(cookie);
    const authorized = { ...options, csrf, cookie };
    assert.equal(
      (
        await request(port, {
          ...authorized,
          path: "/admin/v1/official-models/invalid/archive",
        })
      ).status,
      400,
    );
    for (const action of ["archive", "restore"]) {
      const response = await request(port, {
        ...authorized,
        path: `${path}/${action}`,
      });
      assert.equal(response.status, 200, response.text);
      assert.equal(
        Boolean(JSON.parse(response.text).archivedAt),
        action === "archive",
      );
    }
    assert.deepEqual(calls, [
      [id, true],
      [id, false],
    ]);
  } finally {
    await closeAdminApiServer(server, 1_000);
  }
});

test("Admin official model templates and image protocols accept supported choices and reject unknown settings", async () => {
  const { server, port } = await listen();
  try {
    const csrfResponse = await request(port, { path: "/admin/v1/auth/csrf" });
    const csrf = JSON.parse(csrfResponse.text).token as string;
    const cookie = csrfResponse.headers["set-cookie"]?.[0]?.split(";")[0];
    assert(cookie);
    for (const [query, expected] of [
      ["page=1&withFailures=true&status=failed", 200],
      ["page=10000", 200],
      ["page=10001", 400],
      ["page=9999999", 400],
      ["detailId=invalid", 400],
      ["detailId=123e4567-e89b-42d3-a456-426614174000", 200],
      ["page=-1", 400],
      ["status=other", 400],
      ["withFailures=1", 400],
    ] as const) {
      assert.equal(
        (
          await request(port, {
            path: "/admin/v1/official-image-tasks?" + query,
          })
        ).status,
        expected,
      );
    }
    for (const [patch, expected] of [
      [{ status: "active" }, 400],
      [
        { status: "disabled", expectedUpdatedAt: "2026-12-24T00:00:00.000Z" },
        200,
      ],
      [{ status: "disabled", expectedUpdatedAt: "invalid" }, 400],
    ] as const) {
      const response = await request(port, {
        path: "/admin/v1/official-models/123e4567-e89b-42d3-a456-426614174000",
        method: "POST",
        origin: "http://localhost:5174",
        csrf,
        cookie,
        body: patch,
      });
      assert.equal(response.status, expected, response.text);
    }
    for (const enabled of [true, false, "false"]) {
      const response = await request(port, {
        path: "/admin/v1/official-models",
        method: "POST",
        origin: "http://localhost:5174",
        csrf,
        cookie,
        body: {
          ...bodyFor("/official-models"),
          primaryEnabled: true,
          fallbackChannels: [
            {
              providerRevisionId: "21111111-1111-4111-8111-111111111111",
              upstreamModelId: "test",
              enabled,
              imageApiProtocol: "auto",
              parameterTemplate: "auto",
            },
          ],
        },
      });
      assert.equal(response.status, typeof enabled === "boolean" ? 201 : 400);
    }
    for (const parameterTemplate of [
      "auto",
      "generic",
      "gpt-image",
      "nano-banana",
      "invalid",
    ]) {
      const response = await request(port, {
        path: "/admin/v1/official-models",
        method: "POST",
        origin: "http://localhost:5174",
        csrf,
        cookie,
        body: { ...bodyFor("/official-models"), parameterTemplate },
      });
      assert.equal(
        response.status,
        parameterTemplate === "invalid" ? 400 : 201,
      );
    }
    for (const imageApiProtocol of [
      "auto",
      "gemini-generate-content",
      "openai-images",
      "openai-chat-completions",
      "invalid",
    ]) {
      const response = await request(port, {
        path: "/admin/v1/official-models",
        method: "POST",
        origin: "http://localhost:5174",
        csrf,
        cookie,
        body: { ...bodyFor("/official-models"), imageApiProtocol },
      });
      assert.equal(response.status, imageApiProtocol === "invalid" ? 400 : 201);
    }
  } finally {
    await closeAdminApiServer(server, 1_000);
  }
});

test("Admin Fastify keeps writes behind CSRF and docs outside production", async () => {
  const development = await listen();
  try {
    const denied = await request(development.port, {
      path: "/admin/v1/auth/logout",
      method: "POST",
      origin: "http://localhost:5174",
    });
    assert.equal(denied.status, 403);
    assert.equal(JSON.parse(denied.text).error.code, "ADMIN_ACCESS_DENIED");
    assert.equal(
      (await request(development.port, { path: "/docs/json" })).status,
      200,
    );
  } finally {
    await closeAdminApiServer(development.server, 1_000);
  }

  const production = await listen({ env: "production" });
  try {
    assert.equal(
      (await request(production.port, { path: "/docs/json" })).status,
      404,
    );
  } finally {
    await closeAdminApiServer(production.server, 1_000);
  }
});

test("deferred official chat administration routes remain unavailable", async () => {
  const { server, port } = await listen();
  try {
    const csrfResponse = await request(port, { path: "/admin/v1/auth/csrf" });
    const csrf = JSON.parse(csrfResponse.text).token as string;
    const cookie = csrfResponse.headers["set-cookie"]?.[0]?.split(";")[0];
    for (const [method, path] of [
      ["GET", "/admin/v1/official-chat-models"],
      ["POST", "/admin/v1/official-chat-models"],
      [
        "POST",
        "/admin/v1/official-chat-models/123e4567-e89b-42d3-a456-426614174000",
      ],
    ]) {
      const response = await request(port, {
        method,
        path,
        cookie,
        csrf,
        origin: "http://localhost:5174",
        ...(method === "POST" ? { body: {} } : {}),
      });
      assert.equal(response.status, 404, `${method} ${path}`);
    }
  } finally {
    await closeAdminApiServer(server, 1_000);
  }
});
