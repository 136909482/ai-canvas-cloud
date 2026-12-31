import assert from "node:assert/strict";
import http from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import pg from "pg";
import type {
  AssetLibraryItemsResponse,
  AssetUploadResponse,
  AssetUrlResponse,
  ProjectGraphResponse,
  ProjectsResponse,
  WorkspaceUsageResponse,
} from "@ai-canvas-cloud/contracts";
import { createFastifyApiServer } from "../dist/fastify/server.js";
import { closeApiServer } from "../dist/serverLifecycle.js";
import {
  createPostgresAssetService,
  createPostgresAssetLibraryService,
  createPostgresAuthService,
  createPostgresMigrationAssetUploadService,
  createPostgresMigrationExportService,
  createPostgresMigrationImportService,
  createPostgresProjectGraphService,
  createPostgresProjectService,
  createPostgresProjectSnapshotService,
  createPostgresWorkspaceUsageService,
  createPostgresCanvasPreferencesService,
  createS3ObjectStorage,
  createWorkspaceAuthorizationService,
  isolateCurrentSchemaSql,
  loadDotEnv,
  type AuthEmailService,
} from "@ai-canvas-cloud/server";
import { createMemoryRateLimiter } from "./rateLimit.ts";
import type { ApiConfig } from "./config.ts";

loadDotEnv();

const databaseUrl = process.env.DATABASE_URL;
const s3Endpoint = process.env.S3_ENDPOINT;
const s3Bucket = process.env.S3_BUCKET;
const s3Region = process.env.S3_REGION;
const s3AccessKeyId = process.env.S3_ACCESS_KEY_ID;
const s3SecretAccessKey = process.env.S3_SECRET_ACCESS_KEY;

type JsonResponse = {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: unknown;
};

class BrowserContext {
  private readonly cookies = new Map<string, string>();

  constructor(
    private readonly userAgent: string,
    private readonly deviceId: string,
  ) {}

  async request(
    port: number,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<JsonResponse> {
    const bodyText = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const request = http.request(
        {
          host: "127.0.0.1",
          port,
          path,
          method,
          headers: {
            origin: "http://localhost:5173",
            "user-agent": this.userAgent,
            ...(this.cookies.size > 0
              ? {
                  cookie: [...this.cookies]
                    .map(([key, value]) => `${key}=${value}`)
                    .join("; "),
                }
              : {}),
            ...(bodyText === undefined
              ? {}
              : {
                  "content-type": "application/json",
                  "content-length": Buffer.byteLength(bodyText),
                }),
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () => {
            const setCookies = response.headers["set-cookie"] ?? [];
            for (const header of setCookies) {
              const first = header.split(";", 1)[0] ?? "";
              const separator = first.indexOf("=");
              if (separator < 1) continue;
              const key = first.slice(0, separator);
              const value = first.slice(separator + 1);
              if (/max-age=0|expires=Thu, 01 Jan 1970/i.test(header))
                this.cookies.delete(key);
              else this.cookies.set(key, value);
            }
            const text = Buffer.concat(chunks).toString("utf8");
            let parsed: unknown = null;
            if (text) {
              try {
                parsed = JSON.parse(text) as unknown;
              } catch {
                parsed = text;
              }
            }
            resolve({
              statusCode: response.statusCode ?? 0,
              headers: response.headers,
              body: parsed,
            });
          });
        },
      );
      request.on("error", reject);
      if (bodyText !== undefined) request.write(bodyText);
      request.end();
    });
  }

  registerBody(username: string, email: string, password: string) {
    return {
      username,
      email,
      password,
      acceptedTermsAndPrivacy: true,
      deviceId: this.deviceId,
    };
  }

  loginBody(identifier: string, password: string, force = false) {
    return {
      identifier,
      password,
      deviceId: this.deviceId,
      ...(force ? { force: true } : {}),
    };
  }
}

function listen(server: http.Server) {
  return new Promise<number>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      assert(address && typeof address === "object");
      resolve(address.port);
    });
  });
}

function createCapturedAuthEmailService() {
  let passwordResetCode = "";

  const service: AuthEmailService = {
    async sendRegistrationEmailCode() {},
    async sendPasswordResetEmail(input) {
      passwordResetCode = input.code;
    },
  };

  return {
    service,
    getPasswordResetCode: () => passwordResetCode,
  };
}

function errorCode(response: JsonResponse) {
  return (response.body as { error?: { code?: string } }).error?.code;
}

async function runCloudE2E() {
  const runId = randomUUID().replaceAll("-", "");
  const schemaName = `cloud_e2e_${runId}`;
  const admin = new pg.Client({ connectionString: databaseUrl });
  let pool: pg.Pool | undefined;
  let server: http.Server | undefined;
  let objectStorage: ReturnType<typeof createS3ObjectStorage> | undefined;

  try {
    await admin.connect();
    await admin.query(`CREATE SCHEMA "${schemaName}"`);
    pool = new pg.Pool({
      connectionString: databaseUrl,
      max: 6,
      options: `-c search_path=${schemaName},public`,
    });
    const migrations = (
      await readdir(join(process.cwd(), "server", "db", "migrations"))
    )
      .filter((fileName) => fileName.endsWith(".sql"))
      .sort();
    for (const fileName of migrations) {
      await pool.query(
        isolateCurrentSchemaSql(
          await readFile(
            join(process.cwd(), "server", "db", "migrations", fileName),
            "utf8",
          ),
          schemaName,
        ),
      );
    }

    objectStorage = createS3ObjectStorage({
      endpoint: s3Endpoint!,
      publicEndpoint: s3Endpoint!,
      bucket: s3Bucket!,
      region: s3Region!,
      accessKeyId: s3AccessKeyId!,
      secretAccessKey: s3SecretAccessKey!,
      forcePathStyle: true,
    });
    const authorization = createWorkspaceAuthorizationService(pool);
    const authEmailService = createCapturedAuthEmailService();
    const authService = createPostgresAuthService(pool, {
      baseURL: "http://127.0.0.1:8787",
      secret: `cloud-e2e-secret-${runId}`,
      publicWebUrl: "http://localhost:5173",
      trustedOrigins: ["http://localhost:5173"],
      environment: "test",
      emailService: authEmailService.service,
    });
    const assetService = createPostgresAssetService(pool, {
      authorizationService: authorization,
      objectStorage,
    });
    const projectService = createPostgresProjectService(pool, {
      authorizationService: authorization,
    });
    const projectGraphService = createPostgresProjectGraphService(pool, {
      authorizationService: authorization,
    });
    const projectSnapshotService = createPostgresProjectSnapshotService(pool, {
      authorizationService: authorization,
    });
    const workspaceUsageService = createPostgresWorkspaceUsageService(pool, {
      authorizationService: authorization,
    });
    const settingsService = createPostgresCanvasPreferencesService(pool, {
      authorizationService: authorization,
    });
    const migrationImportService = createPostgresMigrationImportService(pool, {
      authorizationService: authorization,
    });
    const migrationAssetUploadService =
      createPostgresMigrationAssetUploadService(pool, objectStorage, {
        authorizationService: authorization,
      });
    const migrationExportService = createPostgresMigrationExportService(
      pool,
      objectStorage,
      { authorizationService: authorization },
    );

    const config: ApiConfig = {
      env: "test",
      logLevel: "error",
      host: "127.0.0.1",
      port: 0,
      trustProxy: false,
      shutdownTimeoutMs: 2_000,
      betterAuthUrl: "http://127.0.0.1:8787",
      betterAuthSecret: `cloud-e2e-secret-${runId}`,
      webPublicUrl: "http://localhost:5173",
      webAllowedOrigins: ["http://localhost:5173"],
      databaseUrl: databaseUrl!,
      redisUrl: "redis://127.0.0.1:6379",
      s3Endpoint: s3Endpoint!,
      s3PublicEndpoint: s3Endpoint!,
      s3Bucket: s3Bucket!,
      s3Region: s3Region!,
      s3AccessKeyId: s3AccessKeyId!,
      s3SecretAccessKey: s3SecretAccessKey!,
      devSeedAdmin: false,
      devSeedAdminEmail: "disabled@example.invalid",
      authEmailTransport: "development",
    };

    const createServer = () => {
      const options = {
        config,
        authService,
        assetService,
        assetLibraryService: createPostgresAssetLibraryService(pool!),
        projectService,
        projectGraphService,
        projectSnapshotService,
        workspaceUsageService,
        settingsService,
        migrationImportService,
        migrationAssetUploadService,
        migrationExportService,
        rateLimiter: createMemoryRateLimiter(),
      };
      return createFastifyApiServer(options);
    };
    server = await createServer();
    let port = await listen(server);
    const accountA = new BrowserContext(
      `cloud-e2e-a/${runId}`,
      `device-a-${runId}`,
    );
    const accountB = new BrowserContext(
      `cloud-e2e-b/${runId}`,
      `device-b-${runId}`,
    );
    const emailA = `p7-6-a-${runId}@example.invalid`;
    const emailB = `p7-6-b-${runId}@example.invalid`;
    const usernameSuffix = runId.replaceAll("-", "").slice(0, 18);
    const usernameA = `cloud_a_${usernameSuffix}`;
    const usernameB = `cloud_b_${usernameSuffix}`;
    const password = `p7-6-password-${runId}`;

    const registeredA = await accountA.request(
      port,
      "POST",
      "/api/v1/auth/register",
      accountA.registerBody(usernameA, emailA, password),
    );
    const registeredB = await accountB.request(
      port,
      "POST",
      "/api/v1/auth/register",
      accountB.registerBody(usernameB, emailB, password),
    );
    assert.equal(registeredA.statusCode, 201, JSON.stringify(registeredA.body));
    assert.equal(registeredB.statusCode, 201, JSON.stringify(registeredB.body));
    const workspaceA = (registeredA.body as { workspace: { id: string } })
      .workspace.id;
    const workspaceB = (registeredB.body as { workspace: { id: string } })
      .workspace.id;
    const userNumberA = (registeredA.body as { user: { userNumber: number } })
      .user.userNumber;
    const userNumberB = (registeredB.body as { user: { userNumber: number } })
      .user.userNumber;
    assert.notEqual(workspaceA, workspaceB);
    assert.equal(
      Number.isSafeInteger(userNumberA) && userNumberA >= 10001,
      true,
    );
    assert.equal(
      Number.isSafeInteger(userNumberB) && userNumberB >= 10001,
      true,
    );
    assert.notEqual(userNumberA, userNumberB);
    const sessionResponseA = await accountA.request(
      port,
      "GET",
      "/api/v1/auth/session",
    );
    const sessionResponseB = await accountB.request(
      port,
      "GET",
      "/api/v1/auth/session",
    );
    assert.equal(sessionResponseA.statusCode, 200);
    assert.equal(sessionResponseB.statusCode, 200);
    assert.equal(
      (sessionResponseA.body as { user: { userNumber: number } }).user
        .userNumber,
      userNumberA,
    );
    assert.equal(
      (sessionResponseB.body as { user: { userNumber: number } }).user
        .userNumber,
      userNumberB,
    );

    assert.deepEqual(
      (await accountA.request(port, "GET", "/api/v1/settings")).body,
      { settings: null, updatedAt: null },
    );
    const updatedSettingsA = await accountA.request(
      port,
      "PATCH",
      "/api/v1/settings",
      {
        canvasPerformanceMode: "performance",
        lowQualityPreviewEnabled: false,
      },
    );
    assert.equal(updatedSettingsA.statusCode, 200);
    assert.equal(
      (
        updatedSettingsA.body as {
          settings: { canvasPerformanceMode: string };
        }
      ).settings.canvasPerformanceMode,
      "performance",
    );
    assert.deepEqual(
      (await accountB.request(port, "GET", "/api/v1/settings")).body,
      { settings: null, updatedAt: null },
    );

    const createdProject = await accountA.request(
      port,
      "POST",
      "/api/v1/projects",
      { name: `P7-6 A ${runId}` },
    );
    assert.equal(createdProject.statusCode, 201);
    const projectA = (createdProject.body as { project: { id: string } })
      .project.id;
    const projectBRead = await accountB.request(
      port,
      "GET",
      `/api/v1/projects/${projectA}`,
    );
    const missingRead = await accountB.request(
      port,
      "GET",
      `/api/v1/projects/${randomUUID()}`,
    );
    assert.equal(projectBRead.statusCode, 404);
    assert.equal(missingRead.statusCode, 404);
    assert.equal(errorCode(projectBRead), errorCode(missingRead));
    assert.equal(
      (
        await accountB.request(port, "PATCH", `/api/v1/projects/${projectA}`, {
          name: "forged",
        })
      ).statusCode,
      404,
    );
    assert.equal(
      (
        await accountB.request(
          port,
          "POST",
          `/api/v1/projects/${projectA}/archive`,
          {},
        )
      ).statusCode,
      404,
    );
    assert.equal(
      (await accountA.request(port, "GET", `/api/v1/projects/${projectA}`))
        .statusCode,
      200,
    );

    const sourceNodeId = `source-${runId}`;
    const previewNodeId = `preview-${runId}`;
    const graphPath = `/api/v1/projects/${projectA}/graph`;
    const textNodeId = `text-${runId}`;
    const generatedPreviewData = {
      sourceGenerateNodeId: sourceNodeId,
      resultDisplay: "inline",
    };
    const generatedTextData = {
      text: "生成正文\n第二行",
      richPrompt: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "生成正文" }] },
          { type: "paragraph", content: [{ type: "text", text: "第二行" }] },
        ],
      },
      generationMode: "text",
      generationPrompt: "写两行文字",
      model: `local:${randomUUID()}`,
    };
    const graphBody = (
      baseVersion: number,
      batchId: string,
      operations: unknown[],
    ) => ({
      baseVersion,
      clientId: `browser-${runId}`,
      batchId,
      idempotencyKey: `graph-${batchId}`,
      operations,
    });
    const nodes = [
      {
        id: textNodeId,
        nodeType: "textNode",
        position: { x: 0, y: 480 },
        dataSchemaVersion: 1,
        data: generatedTextData,
      },
      {
        id: sourceNodeId,
        nodeType: "generate",
        position: { x: 0, y: 0 },
        dataSchemaVersion: 1,
        data: {},
      },
      {
        id: previewNodeId,
        nodeType: "preview",
        position: { x: 240, y: 0 },
        dataSchemaVersion: 1,
        data: generatedPreviewData,
      },
    ];
    const graphCreated = await accountA.request(
      port,
      "PATCH",
      graphPath,
      graphBody(
        0,
        "initial",
        nodes.map((node) => ({ type: "upsertNode", node })),
      ),
    );
    assert.equal(graphCreated.statusCode, 200);
    const graphVersion = (graphCreated.body as { version: number }).version;
    assert.equal(graphVersion, 1);
    assert.equal(
      (await accountB.request(port, "GET", graphPath)).statusCode,
      404,
    );

    const concurrent = await Promise.all([
      accountA.request(
        port,
        "PATCH",
        graphPath,
        graphBody(graphVersion, "tab-a", [
          {
            type: "upsertNode",
            node: {
              id: `tab-a-${runId}`,
              nodeType: "text",
              position: { x: 0, y: 240 },
              dataSchemaVersion: 1,
              data: {},
            },
          },
        ]),
      ),
      accountA.request(
        port,
        "PATCH",
        graphPath,
        graphBody(graphVersion, "tab-b", [
          {
            type: "upsertNode",
            node: {
              id: `tab-b-${runId}`,
              nodeType: "text",
              position: { x: 0, y: 360 },
              dataSchemaVersion: 1,
              data: {},
            },
          },
        ]),
      ),
    ]);
    assert.equal(
      concurrent.filter((response) => response.statusCode === 200).length,
      1,
    );
    assert.equal(
      concurrent.filter((response) => response.statusCode === 409).length,
      1,
    );
    const currentGraph = await accountA.request(port, "GET", graphPath);
    assert.equal(currentGraph.statusCode, 200);
    assert.deepEqual(
      (
        currentGraph.body as { nodes: Array<{ id: string; data: unknown }> }
      ).nodes.find((node) => node.id === textNodeId)?.data,
      generatedTextData,
    );
    assert.deepEqual(
      (
        currentGraph.body as { nodes: Array<{ id: string; data: unknown }> }
      ).nodes.find((node) => node.id === previewNodeId)?.data,
      generatedPreviewData,
    );
    const currentVersion = (
      currentGraph.body as { version: number; sequence: number }
    ).version;
    const currentSequence = (
      currentGraph.body as { version: number; sequence: number }
    ).sequence;

    const checkpoint = await accountA.request(
      port,
      "POST",
      `/api/v1/projects/${projectA}/checkpoints`,
      {
        expectedVersion: currentVersion,
        expectedSequence: currentSequence,
      },
    );
    assert.equal(checkpoint.statusCode, 201);
    assert.equal(
      (
        await accountB.request(
          port,
          "GET",
          `/api/v1/projects/${projectA}/revisions`,
        )
      ).statusCode,
      404,
    );

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const asset = await accountA.request(
      port,
      "POST",
      "/api/v1/assets/uploads",
      {
        projectId: projectA,
        originalFileName: `p7-6-${runId}.png`,
        mimeType: "image/png",
        byteSize: png.byteLength,
        sha256: createHash("sha256").update(png).digest("hex"),
        assetKind: "upload",
        purpose: "image",
        deferLibraryEnrollment: true,
        idempotencyKey: `asset-${runId}`,
      },
    );
    assert.equal(asset.statusCode, 201);
    const assetBody = asset.body as {
      asset: { id: string };
      directUpload: {
        url: string;
        method: string;
        headers: Record<string, string>;
      };
    };
    assert.equal(assetBody.directUpload.method, "PUT");
    const uploadResponse = await fetch(assetBody.directUpload.url, {
      method: "PUT",
      headers: assetBody.directUpload.headers,
      body: png,
      redirect: "error",
    });
    assert(uploadResponse.ok);
    const completedAsset = await accountA.request(
      port,
      "POST",
      `/api/v1/assets/uploads/${(asset.body as { upload: { id: string } }).upload.id}/complete`,
    );
    assert.equal(completedAsset.statusCode, 200);
    const assetId = assetBody.asset.id;
    const completedRetry = await accountA.request(
      port,
      "POST",
      "/api/v1/assets/uploads",
      {
        projectId: projectA,
        originalFileName: `p7-6-${runId}.png`,
        mimeType: "image/png",
        byteSize: png.byteLength,
        sha256: createHash("sha256").update(png).digest("hex"),
        assetKind: "upload",
        purpose: "image",
        deferLibraryEnrollment: true,
        idempotencyKey: `asset-${runId}`,
      },
    );
    assert.equal(completedRetry.statusCode, 201);
    const retriedAsset = completedRetry.body as AssetUploadResponse;
    assert.equal(retriedAsset.asset.id, assetId);
    assert.equal(retriedAsset.upload.status, "completed");
    assert.equal(retriedAsset.directUpload, null);
    assert.equal(
      (await accountA.request(port, "GET", `/api/v1/assets/${assetId}/url`))
        .statusCode,
      200,
    );
    const assetForbidden = await accountB.request(
      port,
      "GET",
      `/api/v1/assets/${assetId}/url`,
    );
    assert.equal(assetForbidden.statusCode, 404);
    assert.equal("url" in (assetForbidden.body as object), false);

    const libraryPath = "/api/v1/asset-library";
    const libraryBeforeGraph = await accountA.request(
      port,
      "GET",
      `${libraryPath}/items`,
    );
    assert.equal(libraryBeforeGraph.statusCode, 200);
    assert.deepEqual(
      (libraryBeforeGraph.body as AssetLibraryItemsResponse).items,
      [],
    );
    const panoramaSaved = await accountA.request(
      port,
      "PATCH",
      graphPath,
      graphBody(currentVersion, "panorama-upload", [
        {
          type: "upsertNode",
          node: {
            id: `panorama-${runId}`,
            nodeType: "panoramaNode",
            position: { x: 240, y: 240 },
            size: { width: 320, height: 180 },
            dataSchemaVersion: 1,
            data: {
              imageAsset: { assetId, relativePath: `cloud-assets/${assetId}` },
            },
          },
        },
      ]),
    );
    assert.equal(panoramaSaved.statusCode, 200);
    const panoramaVersion = (panoramaSaved.body as { version: number }).version;
    const readProjects = async (device: BrowserContext, include = true) => {
      const path = "/api/v1/projects" + (include ? "?includePreview=1" : "");
      const response = await device.request(port, "GET", path);
      assert.equal(response.statusCode, 200);
      return (response.body as ProjectsResponse).projects;
    };
    const [summary] = await readProjects(accountA, false);
    assert.equal(summary?.id, projectA);
    assert.equal("previewNodes" in summary, false);
    const [withPreview] = await readProjects(accountA);
    assert.equal(withPreview?.id, projectA);
    const preview = withPreview.previewNodes;
    assert(preview && preview.length <= 8);
    assert.deepEqual(
      preview.find((node) => node.id === `panorama-${runId}`),
      {
        id: `panorama-${runId}`,
        nodeType: "panoramaNode",
        x: 240,
        y: 240,
        width: 320,
        height: 180,
        assetId,
      },
    );
    const textPreview = preview.find((node) => node.id === textNodeId);
    assert(textPreview);
    assert.equal(textPreview.assetId, null);
    assert.equal("data" in textPreview, false);
    const libraryList = await accountA.request(
      port,
      "GET",
      `${libraryPath}/items`,
    );
    assert.equal(libraryList.statusCode, 200, JSON.stringify(libraryList.body));
    assert.equal(libraryList.headers["cache-control"], "no-store");
    const libraryItem = (
      libraryList.body as { items: Array<{ id: string; assetId: string }> }
    ).items.find((i) => i.assetId === assetId)!;
    assert(libraryItem);
    assert.equal(
      (
        (await accountB.request(port, "GET", `${libraryPath}/items`)).body as {
          items: unknown[];
        }
      ).items.length,
      0,
    );
    assert.equal(
      (
        await accountB.request(
          port,
          "PATCH",
          `${libraryPath}/items/${libraryItem.id}`,
          { name: "cross-account" },
        )
      ).statusCode,
      404,
    );
    const folderCreated = await accountA.request(
      port,
      "POST",
      `${libraryPath}/folders`,
      { name: "E2E Assets", idempotencyKey: randomUUID() },
    );
    assert.equal(
      folderCreated.statusCode,
      201,
      JSON.stringify(folderCreated.body),
    );
    const folderId = (folderCreated.body as { folder: { id: string } }).folder
      .id;
    assert.equal(
      (
        await accountA.request(
          port,
          "PATCH",
          `${libraryPath}/items/${libraryItem.id}`,
          { name: "跨设备图片.png", folderId, favorite: true },
        )
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await accountB.request(port, "POST", `${libraryPath}/items/batch`, {
          ids: [libraryItem.id],
          action: "trash",
        })
      ).statusCode,
      404,
    );
    assert.equal(
      (
        await accountA.request(
          port,
          "GET",
          `${libraryPath}/items?userId=forged`,
        )
      ).statusCode,
      400,
    );
    assert.equal(
      (await accountA.request(port, "GET", `${libraryPath}/items?favorite=yes`))
        .statusCode,
      400,
    );

    const sessionsA = await accountA.request(
      port,
      "GET",
      "/api/v1/auth/sessions",
    );
    const devicesA = await accountA.request(
      port,
      "GET",
      "/api/v1/auth/devices",
    );
    assert.equal(sessionsA.statusCode, 200);
    assert.equal(devicesA.statusCode, 200);
    const sessionA = (
      sessionsA.body as { sessions: Array<{ id: string }> }
    ).sessions.find((session) => session.current);
    const deviceA = (
      devicesA.body as { devices: Array<{ id: string }> }
    ).devices.find((device) => device.current);
    assert(sessionA && deviceA);
    assert.equal(
      (
        await accountB.request(
          port,
          "DELETE",
          `/api/v1/auth/sessions/${sessionA.id}`,
        )
      ).statusCode,
      404,
    );
    assert.equal(
      (
        await accountB.request(
          port,
          "DELETE",
          `/api/v1/auth/devices/${deviceA.id}`,
        )
      ).statusCode,
      404,
    );

    await closeApiServer(server, 2_000);
    server = await createServer();
    port = await listen(server);
    assert.equal(
      (await accountA.request(port, "GET", "/api/v1/auth/session")).statusCode,
      200,
    );
    assert.equal(
      (
        (await accountA.request(port, "GET", "/api/v1/settings")).body as {
          settings: { lowQualityPreviewEnabled: boolean };
        }
      ).settings.lowQualityPreviewEnabled,
      false,
    );
    assert.equal(
      (await accountB.request(port, "GET", `/api/v1/projects/${projectA}`))
        .statusCode,
      404,
    );

    const takeover = new BrowserContext(
      `cloud-e2e-a-takeover/${runId}`,
      `device-a-takeover-${runId}`,
    );
    assert.equal(
      (
        await takeover.request(
          port,
          "POST",
          "/api/v1/auth/login",
          takeover.loginBody(usernameA.toLocaleUpperCase("en-US"), password),
        )
      ).statusCode,
      409,
    );
    assert.equal(
      (
        await takeover.request(
          port,
          "POST",
          "/api/v1/auth/login",
          takeover.loginBody(emailA, password, true),
        )
      ).statusCode,
      200,
    );
    assert.notEqual(
      (await accountA.request(port, "GET", "/api/v1/auth/session")).statusCode,
      200,
    );

    const secondDeviceGraph = await takeover.request(port, "GET", graphPath);
    assert.deepEqual((await readProjects(takeover))[0]?.previewNodes, preview);
    const secondDeviceLibrary = await takeover.request(
      port,
      "GET",
      `${libraryPath}/items?favorite=true`,
    );
    assert.equal(secondDeviceLibrary.statusCode, 200);
    const secondDeviceItem = (
      secondDeviceLibrary.body as {
        items: Array<{ id: string; name: string; folderId: string }>;
      }
    ).items.find((i) => i.id === libraryItem.id)!;
    assert.equal(secondDeviceItem.name, "跨设备图片.png");
    assert.equal(secondDeviceItem.folderId, folderId);
    assert.equal(
      (
        await takeover.request(port, "POST", `${libraryPath}/items/batch`, {
          ids: [libraryItem.id],
          action: "trash",
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        (await takeover.request(port, "GET", `${libraryPath}/items`)).body as {
          items: unknown[];
        }
      ).items.some((i) => (i as { id: string }).id === libraryItem.id),
      false,
    );
    assert.equal(
      (await takeover.request(port, "GET", `/api/v1/assets/${assetId}/url`))
        .statusCode,
      200,
    );
    assert.equal(
      (
        await takeover.request(port, "POST", `${libraryPath}/items/batch`, {
          ids: [libraryItem.id],
          action: "restore",
        })
      ).statusCode,
      200,
    );
    assert.equal(secondDeviceGraph.statusCode, 200);
    assert.deepEqual(
      (
        secondDeviceGraph.body as {
          nodes: Array<{ id: string; data: unknown }>;
        }
      ).nodes.find((node) => node.id === textNodeId)?.data,
      generatedTextData,
    );
    assert.deepEqual(
      (
        secondDeviceGraph.body as {
          nodes: Array<{ id: string; data: unknown }>;
        }
      ).nodes.find((node) => node.id === previewNodeId)?.data,
      generatedPreviewData,
    );

    // Exercise library retention through HTTP and real object reads, including
    // both physical files; service-only fixtures cannot catch route/URL gaps.
    const thumbnailUpload = await takeover.request(
      port,
      "POST",
      "/api/v1/assets/uploads",
      {
        projectId: projectA,
        originalFileName: `thumbnail-${runId}.png`,
        mimeType: "image/png",
        byteSize: png.byteLength,
        sha256: createHash("sha256").update(png).digest("hex"),
        assetKind: "thumbnail",
        purpose: "thumbnail",
        referenceRole: "thumbnail",
        thumbnailParentAssetId: assetId,
        idempotencyKey: `thumbnail-${runId}`,
      },
    );
    assert.equal(thumbnailUpload.statusCode, 201);
    const thumbnail = thumbnailUpload.body as AssetUploadResponse;
    assert(thumbnail.directUpload);
    assert.ok(
      (
        await fetch(thumbnail.directUpload.url, {
          method: thumbnail.directUpload.method,
          headers: thumbnail.directUpload.headers,
          body: png,
          redirect: "error",
        })
      ).ok,
    );
    assert.equal(
      (
        await takeover.request(
          port,
          "POST",
          `/api/v1/assets/uploads/${thumbnail.upload.id}/complete`,
        )
      ).statusCode,
      200,
    );
    const readLibrary = async () => {
      const response = await takeover.request(
        port,
        "GET",
        `${libraryPath}/items`,
      );
      assert.equal(response.statusCode, 200);
      const items = (response.body as AssetLibraryItemsResponse).items;
      assert.equal(items.length, 1, "thumbnail must not appear independently");
      assert.equal(items[0]!.id, libraryItem.id);
      assert.equal(items[0]!.assetId, assetId);
      assert.equal(items[0]!.thumbnailAssetId, thumbnail.asset.id);
      return items[0]!;
    };
    const readUsage = async () => {
      const response = await takeover.request(
        port,
        "GET",
        "/api/v1/workspaces/current/usage",
      );
      assert.equal(response.statusCode, 200);
      const usage = response.body as WorkspaceUsageResponse;
      assert.equal(usage.storage.totalBytes, png.byteLength * 2);
      assert.equal(usage.storage.reservedBytes, 0);
      return usage;
    };
    const readOriginals = async () => {
      for (const id of [assetId, thumbnail.asset.id]) {
        const response = await takeover.request(
          port,
          "GET",
          `/api/v1/assets/${id}/url`,
        );
        assert.equal(response.statusCode, 200);
        const signed = response.body as AssetUrlResponse;
        assert.equal(signed.assetId, id);
        const downloaded = await fetch(signed.url, { redirect: "error" });
        assert.ok(downloaded.ok);
        assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), png);
        assert.equal(
          (await accountB.request(port, "GET", `/api/v1/assets/${id}/url`))
            .statusCode,
          404,
        );
      }
    };
    await readLibrary();
    await readUsage();
    await readOriginals();
    const reusedProject = await takeover.request(
      port,
      "POST",
      "/api/v1/projects",
      {
        name: `Library reuse ${runId}`,
      },
    );
    assert.equal(reusedProject.statusCode, 201);
    const reusedProjectId = (reusedProject.body as { project: { id: string } })
      .project.id;
    const reusedGraphPath = `/api/v1/projects/${reusedProjectId}/graph`;
    const reusedNodeId = `library-reuse-${runId}`;
    const reuseBody = graphBody(0, "library-reuse", [
      {
        type: "upsertNode",
        node: {
          id: reusedNodeId,
          nodeType: "imageNode",
          position: { x: 0, y: 0 },
          dataSchemaVersion: 1,
          data: {
            name: "跨设备图片.png",
            imageAsset: {
              assetId,
              relativePath: `cloud-assets/${assetId}`,
              thumbnailRelativePath: `cloud-assets/${thumbnail.asset.id}`,
            },
          },
        },
      },
    ]);
    const reused = await takeover.request(
      port,
      "PATCH",
      reusedGraphPath,
      reuseBody,
    );
    assert.equal(reused.statusCode, 200);
    const reusedPreview = (await readProjects(takeover)).find(
      (item) => item.id === reusedProjectId,
    )?.previewNodes;
    assert(reusedPreview);
    assert.equal(reusedPreview.length, 1);
    assert.equal(reusedPreview[0]?.id, reusedNodeId);
    assert.equal(reusedPreview[0]?.assetId, thumbnail.asset.id);
    assert.deepEqual(await readProjects(accountB), []);
    const retried = await takeover.request(
      port,
      "PATCH",
      reusedGraphPath,
      reuseBody,
    );
    assert.equal(retried.statusCode, 200);
    assert.deepEqual(
      retried.body,
      reused.body,
      "graph retries must not duplicate the node",
    );
    assert.equal(
      (
        await takeover.request(
          port,
          "PATCH",
          graphPath,
          graphBody(
            panoramaVersion,
            "library-source-reference",
            reuseBody.operations,
          ),
        )
      ).statusCode,
      200,
    );
    await readLibrary();
    await readUsage();
    // Delete the original canvas, then remove the reused node as an undo would.
    const deletedSource = await takeover.request(
      port,
      "DELETE",
      `/api/v1/projects/${projectA}`,
    );
    assert.equal(deletedSource.statusCode, 200);
    assert.equal(
      (deletedSource.body as { releasedBytes: number }).releasedBytes,
      0,
    );
    await readOriginals();
    const removed = await takeover.request(
      port,
      "PATCH",
      reusedGraphPath,
      graphBody(1, "library-undo", [
        { type: "deleteNode", nodeId: reusedNodeId },
      ]),
    );
    assert.equal(removed.statusCode, 200);
    const undone = await takeover.request(port, "GET", reusedGraphPath);
    assert.equal(undone.statusCode, 200);
    assert.equal((undone.body as ProjectGraphResponse).nodes.length, 0);
    assert.deepEqual(
      (await readProjects(takeover)).map(({ id, previewNodes }) => ({
        id,
        previewNodes,
      })),
      [{ id: reusedProjectId, previewNodes: [] }],
    );
    await readLibrary();
    const unassigned = await readUsage();
    assert.equal(unassigned.unassigned?.usedBytes, png.byteLength * 2);
    assert.equal(unassigned.unassigned?.fileCount, 2);
    await readOriginals();
    // Reinsert the original physical assets after all canvas references are gone.
    assert.equal(
      (
        await takeover.request(port, "PATCH", reusedGraphPath, {
          ...reuseBody,
          baseVersion: 2,
          batchId: "library-reinsert",
          idempotencyKey: "graph-library-reinsert",
        })
      ).statusCode,
      200,
    );
    const trashed = await takeover.request(
      port,
      "POST",
      `${libraryPath}/items/batch`,
      {
        ids: [libraryItem.id],
        action: "trash",
      },
    );
    assert.equal(trashed.statusCode, 200);
    await readUsage();
    await readOriginals();
    const retainedGraph = await takeover.request(port, "GET", reusedGraphPath);
    assert.equal(retainedGraph.statusCode, 200);
    assert.equal(
      (retainedGraph.body as ProjectGraphResponse).nodes[0]?.id,
      reusedNodeId,
    );
    assert.equal(
      (
        await takeover.request(
          port,
          "DELETE",
          `${libraryPath}/folders/${folderId}`,
        )
      ).statusCode,
      200,
    );
    const restored = await takeover.request(
      port,
      "POST",
      `${libraryPath}/items/batch`,
      {
        ids: [libraryItem.id],
        action: "restore",
      },
    );
    assert.equal(restored.statusCode, 200);
    assert.equal((await readLibrary()).folderId, null);
    await readUsage();
    await readOriginals();

    await pool.query(
      `
        UPDATE auth_devices
        SET first_seen_at = now() - interval '11 minutes',
            last_seen_at = now() - interval '11 minutes'
        WHERE user_id = (SELECT id FROM "user" WHERE email = $1)
          AND device_key = $2
      `,
      [emailA, `device-a-takeover-${runId}`],
    );
    const staleTakeover = new BrowserContext(
      `cloud-e2e-a-stale-takeover/${runId}`,
      `device-a-stale-takeover-${runId}`,
    );
    assert.equal(
      (
        await staleTakeover.request(
          port,
          "POST",
          "/api/v1/auth/login",
          staleTakeover.loginBody(emailA, password),
        )
      ).statusCode,
      200,
    );
    assert.notEqual(
      (await takeover.request(port, "GET", "/api/v1/auth/session")).statusCode,
      200,
    );

    const resetPassword = `p7-6-reset-password-${runId}`;
    assert.equal(
      (
        await accountB.request(port, "POST", "/api/v1/auth/password/forgot", {
          email: emailB,
        })
      ).statusCode,
      200,
    );
    const resetCode = authEmailService.getPasswordResetCode();
    assert.match(resetCode, /^\d{6}$/);
    assert.equal(
      (
        await accountB.request(port, "POST", "/api/v1/auth/password/reset", {
          email: emailB,
          code: resetCode,
          password: resetPassword,
        })
      ).statusCode,
      200,
    );
    assert.notEqual(
      (await accountB.request(port, "GET", "/api/v1/auth/session")).statusCode,
      200,
    );

    const resetLogin = new BrowserContext(
      `cloud-e2e-b-reset/${runId}`,
      `device-b-reset-${runId}`,
    );
    assert.equal(
      (
        await resetLogin.request(
          port,
          "POST",
          "/api/v1/auth/login",
          resetLogin.loginBody(emailB, password),
        )
      ).statusCode,
      401,
    );
    assert.equal(
      (
        await resetLogin.request(
          port,
          "POST",
          "/api/v1/auth/login",
          resetLogin.loginBody(emailB, resetPassword),
        )
      ).statusCode,
      200,
    );
  } finally {
    if (server) await closeApiServer(server, 2_000).catch(() => undefined);
    if (pool) {
      if (objectStorage) {
        const managedObjects = await pool
          .query<{ object_key: string }>(
            `
          SELECT object_key FROM assets
          UNION SELECT object_key FROM migration_import_asset_uploads
          UNION SELECT archive_object_key AS object_key FROM migration_exports WHERE archive_object_key IS NOT NULL
        `,
          )
          .catch(() => ({ rows: [] as Array<{ object_key: string }> }));
        for (const row of managedObjects.rows) {
          await objectStorage
            .deleteObject(row.object_key)
            .catch(() => undefined);
        }
      }
      await pool.end();
    }
    if (admin.readyForQuery) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    }
    await admin.end();
  }
}

const cloudE2ESkip =
  databaseUrl &&
  s3Endpoint &&
  s3Bucket &&
  s3Region &&
  s3AccessKeyId &&
  s3SecretAccessKey
    ? false
    : "DATABASE_URL and S3 test dependencies are not configured";

test(
  "cloud API two-account E2E keeps projects, graph, assets, settings, sessions and devices isolated",
  { skip: cloudE2ESkip },
  runCloudE2E,
);
