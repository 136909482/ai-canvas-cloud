import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { mkdir } from "node:fs/promises";

const browserUrl = process.env.ASSET_LIBRARY_BROWSER_URL;
const playwrightModule = process.env.BROWSER_TEST_PLAYWRIGHT_MODULE;
const executablePath = process.env.BROWSER_TEST_EXECUTABLE;
const enabled = browserUrl && playwrightModule && executablePath;
const stamp = "2026-11-05T00:00:00.000Z";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZxrQAAAAASUVORK5CYII=",
  "base64",
);

// Browser UI contract tests use isolated contexts and explicit API fixtures.
// Real PostgreSQL/S3, authorization and device isolation remain in cloudE2E.
test(
  "asset library browser covers selection, navigation, reuse, retry, responsive layout and account isolation",
  {
    skip: enabled
      ? false
      : "ASSET_LIBRARY_BROWSER_URL, BROWSER_TEST_PLAYWRIGHT_MODULE and BROWSER_TEST_EXECUTABLE are required",
    timeout: 120_000,
  },
  async () => {
    const { chromium } = await import(pathToFileURL(playwrightModule).href);
    const browser = await chromium.launch({ headless: true, executablePath });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (
        message.type() === "error" &&
        !message.text().includes("Failed to load resource")
      )
        errors.push(message.text());
    });
    const workspace = {
      id: "22222222-2222-4222-8222-222222222222",
      type: "personal",
      name: "测试工作区",
      role: "owner",
      status: "active",
      planKey: "free",
    };
    let userId = "11111111-1111-4111-8111-111111111111";
    const project = {
      id: "66666666-6666-4666-8666-666666666666",
      name: "测试画布",
      version: 0,
      lastSequence: 0,
      nodeCount: 0,
      edgeCount: 0,
      archivedAt: null,
      createdAt: stamp,
      updatedAt: stamp,
    };
    const graph = {
      projectId: project.id,
      version: 0,
      sequence: 0,
      nodes: [],
      edges: [],
    };
    const folders = [
      {
        id: "55555555-5555-4555-8555-555555555555",
        name: "建筑灵感",
        createdAt: stamp,
        updatedAt: stamp,
      },
    ];
    const items = Array.from({ length: 1005 }, (_, i) => ({
      id: `33333333-3333-4333-8333-${String(i).padStart(12, "0")}`,
      assetId: `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`,
      thumbnailAssetId: null,
      name: `秋日风景-${i + 1}.png`,
      folderId: null,
      favorite: false,
      state: "active",
      collectedAt: stamp,
      updatedAt: stamp,
      trashedAt: null,
      trashExpiresAt: null,
      mimeType: "image/png",
      byteSize: 1024,
      width: 1200,
      height: 800,
      source: "generated",
    }));
    const requests = [];
    const batches = [];
    const uploads = new Map();
    let failGraph = false;
    let failCompletionOnce = true;
    let expireUploadOnce = true;
    const expiredImageAssetId = items[0].assetId;
    const signatures = new Map();
    await page.route("**/qa-image*", async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (
        params.get("asset") === expiredImageAssetId &&
        params.get("signature") === "1"
      ) {
        await route.fulfill({ status: 403 });
      } else await route.fulfill({ contentType: "image/png", body: png });
    });
    await page.route("**/qa-upload*", (route) =>
      route.fulfill({ status: 200, body: "" }),
    );
    await page.route("**/api/v1/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace("/api/v1", "");
      const method = request.method();
      requests.push({ path, method });
      const body = request.postData() ? request.postDataJSON() : null;
      let json = {};
      if (path === "/auth/session")
        json = {
          user: {
            id: userId,
            userNumber: 1,
            username: "设计师",
            email: "qa@example.test",
            status: "active",
            emailVerified: true,
          },
          workspace,
        };
      else if (path === "/workspaces/current") json = { workspace };
      else if (path === "/settings")
        json = {
          settings: method === "PATCH" ? body : { autosaveIntervalMs: 60000 },
        };
      else if (path === "/credits") json = { balance: 0 };
      else if (path === "/announcements") json = { items: [] };
      else if (path === "/projects")
        json = {
          projects:
            url.searchParams.get("status") === "archived" ? [] : [project],
          nextCursor: null,
        };
      else if (path === `/projects/${project.id}`) json = { project };
      else if (path === `/projects/${project.id}/graph`) {
        if (method === "PATCH") {
          if (failGraph)
            return route.fulfill({
              status: 503,
              json: {
                error: { code: "INTERNAL_ERROR", message: "测试保存失败" },
              },
            });
          assert.equal(body.baseVersion, graph.version);
          assert.ok(body.idempotencyKey);
          for (const operation of body.operations) {
            if (operation.type === "upsertNode")
              graph.nodes = [
                ...graph.nodes.filter((node) => node.id !== operation.node.id),
                operation.node,
              ];
            if (operation.type === "deleteNode")
              graph.nodes = graph.nodes.filter(
                (node) => node.id !== operation.nodeId,
              );
          }
          graph.version++;
          graph.sequence++;
          project.version = graph.version;
          project.lastSequence = graph.sequence;
          json = { ...graph, updatedAt: stamp, applied: true };
        } else json = graph;
      } else if (path === "/workspaces/current/usage")
        json = {
          workspaceId: workspace.id,
          storage: {
            usedBytes: 128000,
            reservedBytes: 0,
            totalBytes: 128000,
            quotaBytes: 104857600,
            availableBytes: 104729600,
          },
          projects: [],
        };
      else if (path === "/asset-library/folders") {
        if (method === "POST") {
          const folder = {
            id: crypto.randomUUID(),
            name: body.name,
            createdAt: stamp,
            updatedAt: stamp,
          };
          folders.push(folder);
          json = { folder };
        } else json = { folders };
      } else if (path.startsWith("/asset-library/folders/")) {
        const id = path.split("/").at(-1);
        const folder = folders.find((value) => value.id === id);
        if (method === "PATCH") {
          folder.name = body.name;
          json = { folder };
        } else {
          folders.splice(folders.indexOf(folder), 1);
          items
            .filter((item) => item.folderId === id)
            .forEach((item) => {
              item.folderId = null;
            });
          json = { ok: true };
        }
      } else if (path === "/asset-library/items/batch") {
        batches.push(body);
        for (const item of items.filter((value) =>
          body.ids.includes(value.id),
        )) {
          if (body.action === "trash") item.state = "trash";
          if (body.action === "restore") item.state = "active";
          if (body.action === "favorite") item.favorite = body.favorite;
          if (body.action === "move") item.folderId = body.folderId;
        }
        json = { items: items.filter((value) => body.ids.includes(value.id)) };
      } else if (path === "/asset-library/items") {
        const start = Number(url.searchParams.get("cursor") ?? 0);
        const folder = url.searchParams.get("folderId");
        const filtered = userId.endsWith("111")
          ? items.filter(
              (item) =>
                item.name.includes(url.searchParams.get("search") ?? "") &&
                item.state === (url.searchParams.get("state") ?? "active") &&
                (!url.searchParams.has("favorite") || item.favorite) &&
                (!folder ||
                  item.folderId ===
                    (folder === "unclassified" ? null : folder)),
            )
          : [];
        json = {
          items: filtered.slice(start, start + 60),
          nextCursor: start + 60 < filtered.length ? String(start + 60) : null,
        };
      } else if (path.startsWith("/asset-library/items/")) {
        const item = items.find((value) => value.id === path.split("/").at(-1));
        Object.assign(item, body);
        json = { item };
      } else if (/^\/assets\/[^/]+\/url$/.test(path)) {
        const id = path.split("/")[2];
        signatures.set(id, (signatures.get(id) ?? 0) + 1);
        json = {
          assetId: id,
          url: `${browserUrl}/qa-image.png?asset=${id}&signature=${signatures.get(id)}`,
          expiresAt: new Date(Date.now() + 600000).toISOString(),
        };
      } else if (path === "/assets/uploads") {
        if (!uploads.has(body.idempotencyKey)) {
          const asset = {
            id: crypto.randomUUID(),
            projectId: null,
            originalFileName: body.originalFileName,
            mimeType: body.mimeType,
            byteSize: body.byteSize,
            width: body.width,
            height: body.height,
            sha256: null,
            assetKind: "upload",
            status: "pending",
            createdAt: stamp,
            updatedAt: stamp,
          };
          uploads.set(body.idempotencyKey, {
            asset,
            upload: {
              id: crypto.randomUUID(),
              assetId: asset.id,
              status: "pending",
              expiresAt: new Date(Date.now() + 600000).toISOString(),
            },
            directUpload: {
              method: "PUT",
              url: `${browserUrl}/qa-upload`,
              headers: {},
              expiresAt: new Date(Date.now() + 600000).toISOString(),
            },
          });
        }
        const existing = uploads.get(body.idempotencyKey);
        if (existing.upload.status === "expired")
          return route.fulfill({
            status: 409,
            json: {
              error: {
                code: "ASSET_UPLOAD_EXPIRED",
                message: "测试上传会话过期",
              },
            },
          });
        json =
          existing.upload.status === "completed"
            ? { ...existing, directUpload: null }
            : existing;
      } else if (/^\/assets\/uploads\/[^/]+\/complete$/.test(path)) {
        const value = [...uploads.values()].find(
          (value) => value.upload.id === path.split("/")[3],
        );
        if (
          value.asset.originalFileName === "expired.png" &&
          expireUploadOnce
        ) {
          expireUploadOnce = false;
          value.upload.status = "expired";
          return route.fulfill({
            status: 409,
            json: {
              error: {
                code: "ASSET_UPLOAD_EXPIRED",
                message: "测试上传会话过期",
              },
            },
          });
        }
        value.asset.status = "completed";
        value.upload.status = "completed";
        if (failCompletionOnce) {
          failCompletionOnce = false;
          return route.fulfill({
            status: 503,
            json: {
              error: { code: "INTERNAL_ERROR", message: "测试完成响应丢失" },
            },
          });
        }
        json = value;
      }
      return route.fulfill({ json });
    });
    const waitItems = async (count) => {
      await page.waitForFunction(
        (expected) =>
          document.querySelectorAll('section[aria-label="个人资产库"] article')
            .length === expected,
        count,
      );
    };
    const noOverflow = async () =>
      assert.equal(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.documentElement.scrollHeight <= innerHeight,
        ),
        true,
      );
    const waitPreview = () =>
      page.waitForFunction(() => {
        const image = document.querySelector(
          'section[aria-label="个人资产库"] article img',
        );
        return (
          image instanceof HTMLImageElement &&
          image.complete &&
          image.naturalWidth > 0
        );
      });
    try {
      await Promise.all([
        page.waitForResponse((response) => {
          const url = new URL(response.url());
          return (
            url.pathname === "/qa-image.png" &&
            url.searchParams.get("asset") === expiredImageAssetId &&
            url.searchParams.get("signature") === "2" &&
            response.ok()
          );
        }),
        page.goto(`${browserUrl}/assets`),
      ]);
      await waitItems(60);
      assert.equal(await page.getByTestId("canvas-chat-button").count(), 0);
      assert.equal(await page.locator("#canvas-chat-panel").count(), 0);
      await waitPreview();
      assert.ok(signatures.size < 60, "only visible cards should be signed");
      await noOverflow();
      await page.getByRole("button", { name: "加载更多", exact: true }).click();
      await waitItems(120);
      await page.getByRole("button", { name: "多选", exact: true }).click();
      await page
        .getByRole("checkbox", { name: "选择已加载图片，最多100张" })
        .check();
      assert.match(await page.locator("main").innerText(), /已选 100/);
      await page
        .getByRole("button", { name: "收藏", exact: true })
        .last()
        .click();
      await waitItems(60);
      assert.equal(batches.at(-1).ids.length, 100);
      assert.equal(batches.at(-1).favorite, true);
      await page.getByRole("button", { name: "取消多选", exact: true }).click();
      await page
        .getByRole("button", { name: "查看 秋日风景-1.png", exact: true })
        .click();
      await page
        .getByLabel("图片名称", { exact: true })
        .fill("重命名后的成品.png");
      await page.getByRole("button", { name: "保存名称", exact: true }).click();
      await page.waitForTimeout(300);
      await page
        .getByRole("button", { name: "添加到画布", exact: true })
        .click();
      await page.waitForURL(`${browserUrl}/canvas?projectId=${project.id}`);
      await page.waitForFunction(
        async () =>
          (
            await import("/src/store/useCanvasStore.ts")
          ).useCanvasStore.getState().nodes.length === 1,
      );
      const reused = await page.evaluate(
        async () =>
          (
            await import("/src/store/useCanvasStore.ts")
          ).useCanvasStore.getState().nodes,
      );
      assert.equal(reused.length, 1);
      assert.equal(reused[0].data.name, "重命名后的成品.png");
      assert.equal(reused[0].data.imageAsset.assetId, items[0].assetId);
      assert.equal(await page.getByTestId("canvas-chat-button").count(), 0);
      assert.equal(uploads.size, 0);
      // Undo affects only the newly added node, never the library item.
      await page.evaluate(async () =>
        (await import("/src/store/useHistoryStore.ts")).useHistoryStore
          .getState()
          .undo(),
      );
      assert.equal(
        await page.evaluate(
          async () =>
            (
              await import("/src/store/useCanvasStore.ts")
            ).useCanvasStore.getState().nodes.length,
        ),
        0,
      );
      assert.equal(items[0].state, "active");
      await page.getByRole("button", { name: "素材库", exact: true }).click();
      await page.getByRole("tab", { name: "个人资产", exact: true }).click();
      await waitItems(60);
      // A rejected graph write must retain the canvas URL and selected panel.
      await page.evaluate(async () =>
        (await import("/src/store/useCanvasStore.ts")).useCanvasStore
          .getState()
          .addTextNode(),
      );
      failGraph = true;
      await page.getByRole("button", { name: "管理资产", exact: true }).click();
      await page.waitForTimeout(400);
      assert.equal(new URL(page.url()).pathname, "/canvas");
      failGraph = false;
      await page.getByRole("button", { name: "管理资产", exact: true }).click();
      await page.waitForURL(`${browserUrl}/assets`);
      await waitItems(60);
      assert.equal(
        requests.filter((request) => request.path.includes("checkpoint"))
          .length,
        0,
      );
      // Folder CRUD and trash/restore exercise the actual management controls.
      const hiddenCanvasNodes = await page.evaluate(
        async () =>
          (
            await import("/src/store/useCanvasStore.ts")
          ).useCanvasStore.getState().nodes.length,
      );
      await page.locator("h1").click();
      await page.keyboard.press("Control+z");
      await page.keyboard.press("Delete");
      assert.equal(
        await page.evaluate(
          async () =>
            (
              await import("/src/store/useCanvasStore.ts")
            ).useCanvasStore.getState().nodes.length,
        ),
        hiddenCanvasNodes,
        "management shortcuts must not change the hidden canvas",
      );
      await page
        .getByRole("button", { name: "新建文件夹", exact: true })
        .click();
      await page
        .getByRole("textbox", { name: "文件夹名称", exact: true })
        .fill("成品归档");
      await page.getByRole("button", { name: "保存", exact: true }).click();
      await page
        .getByRole("button", { name: "成品归档", exact: true })
        .waitFor();
      await page
        .getByRole("button", { name: "管理文件夹", exact: true })
        .click();
      await page
        .getByRole("button", { name: "重命名 成品归档", exact: true })
        .click();
      await page
        .getByRole("textbox", { name: "文件夹名称", exact: true })
        .fill("可复用成品");
      await page.getByRole("button", { name: "保存", exact: true }).click();
      await page
        .getByRole("button", { name: "可复用成品", exact: true })
        .waitFor();
      await page
        .getByRole("button", { name: "管理文件夹", exact: true })
        .click();
      await page
        .getByRole("button", { name: "删除 可复用成品", exact: true })
        .click();
      await page
        .getByRole("button", { name: "删除文件夹", exact: true })
        .click();
      await waitItems(60);
      await page
        .getByRole("button", { name: "查看 重命名后的成品.png", exact: true })
        .click();
      await page
        .getByRole("button", { name: "移入回收站", exact: true })
        .click();
      await page
        .getByRole("button", { name: "移入回收站", exact: true })
        .click();
      await page.getByRole("button", { name: "回收站", exact: true }).click();
      await waitItems(1);
      await page
        .getByRole("button", { name: "查看 重命名后的成品.png", exact: true })
        .click();
      await page.getByRole("button", { name: "恢复图片", exact: true }).click();
      await waitItems(0);
      await page
        .getByRole("button", { name: "全部图片", exact: true })
        .first()
        .click();
      await waitItems(60);
      await page.getByRole("button", { name: "返回画布", exact: true }).click();
      await page.getByRole("button", { name: "素材库", exact: true }).click();
      await page.getByRole("tab", { name: "个人资产", exact: true }).click();
      await waitItems(60);
      await page
        .getByRole("button", { name: "查看 重命名后的成品.png", exact: true })
        .dragTo(page.locator(".react-flow__pane"), {
          targetPosition: { x: 850, y: 450 },
        });
      await page.waitForFunction(
        async () =>
          (
            await import("/src/store/useCanvasStore.ts")
          ).useCanvasStore.getState().nodes.length === 2,
      );
      assert.equal(uploads.size, 0);
      const listQueries = requests.filter(
        (request) => request.path === "/asset-library/items",
      ).length;
      await page.evaluate(async () => {
        const store = (await import("/src/store/useCanvasStore.ts"))
          .useCanvasStore;
        for (let i = 0; i < 20; i++)
          store.setState((state) => ({
            nodes: state.nodes.map((node) => ({
              ...node,
              position: { x: node.position.x + 1, y: node.position.y },
            })),
          }));
      });
      assert.equal(
        requests.filter((request) => request.path === "/asset-library/items")
          .length,
        listQueries,
        "node movement must not query the library",
      );
      await page.getByRole("button", { name: "管理资产", exact: true }).click();
      await page.waitForURL(`${browserUrl}/assets`);
      await waitItems(60);
      if (process.env.BROWSER_TEST_ARTIFACT_DIR) {
        await mkdir(process.env.BROWSER_TEST_ARTIFACT_DIR, { recursive: true });
        await waitPreview();
        await page.screenshot({
          path: `${process.env.BROWSER_TEST_ARTIFACT_DIR}/asset-library-desktop.png`,
        });
      }
      await page.setViewportSize({ width: 390, height: 740 });
      await noOverflow();
      await page
        .getByRole("button", { name: "文件夹筛选", exact: true })
        .click();
      await page.getByRole("option", { name: "未分类", exact: true }).click();
      await waitItems(60);
      await page
        .getByRole("button", { name: "查看 重命名后的成品.png", exact: true })
        .click();
      await noOverflow();
      await page.getByRole("button", { name: "关闭", exact: true }).click();
      if (process.env.BROWSER_TEST_ARTIFACT_DIR) {
        await waitPreview();
        await page.screenshot({
          path: `${process.env.BROWSER_TEST_ARTIFACT_DIR}/asset-library-mobile.png`,
        });
      }
      await page.locator('input[type="file"]').setInputFiles({
        name: "retry.png",
        mimeType: "image/png",
        buffer: png,
      });
      await page
        .getByRole("button", { name: "重试失败图片", exact: true })
        .waitFor();
      await page
        .getByRole("button", { name: "重试失败图片", exact: true })
        .click();
      await page.waitForFunction(
        () => !document.body.innerText.includes("正在上传"),
      );
      assert.equal(
        uploads.size,
        1,
        "ambiguous completion retries reuse one original asset",
      );
      await page.locator('input[type="file"]').setInputFiles({
        name: "expired.png",
        mimeType: "image/png",
        buffer: png,
      });
      await page
        .getByRole("button", { name: "重试失败图片", exact: true })
        .waitFor();
      await page
        .getByRole("button", { name: "重试失败图片", exact: true })
        .click();
      await page
        .getByRole("button", { name: "重试失败图片", exact: true })
        .waitFor({ state: "hidden" });
      await page.waitForFunction(
        () => !document.body.innerText.includes("正在上传"),
      );
      const expiredAttempts = [...uploads.values()].filter(
        (value) => value.asset.originalFileName === "expired.png",
      );
      assert.equal(
        expiredAttempts.length,
        2,
        "an expired upload receives a new key on explicit retry",
      );
      assert.deepEqual(
        expiredAttempts.map((value) => value.upload.status),
        ["expired", "completed"],
      );
      // Native clipboard images create nodes, while editor/hidden-canvas pastes do not.
      await page.getByRole("button", { name: "返回画布", exact: true }).click();
      await page.waitForSelector('[data-canvas-inactive="false"]');
      await page.waitForTimeout(350);
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const baselineNodes = await page.evaluate(
        async () =>
          (
            await import("/src/store/useCanvasStore.ts")
          ).useCanvasStore.getState().nodes.length,
      );
      const copyExternalImage = () =>
        page.evaluate(async () => {
          const canvas = document.createElement("canvas");
          canvas.width = 120;
          canvas.height = 80;
          const blob = await new Promise((resolve) =>
            canvas.toBlob(resolve, "image/png"),
          );
          await navigator.clipboard.write([
            new ClipboardItem({ "image/png": blob }),
          ]);
        });
      const nodeCount = () =>
        page.evaluate(
          async () =>
            (
              await import("/src/store/useCanvasStore.ts")
            ).useCanvasStore.getState().nodes.length,
        );
      const undo = () =>
        page.evaluate(async () =>
          (await import("/src/store/useHistoryStore.ts")).useHistoryStore
            .getState()
            .undo(),
        );
      await page.evaluate(async () => {
        const store = (await import("/src/store/useCanvasStore.ts"))
          .useCanvasStore;
        store.setState((state) => ({
          nodes: state.nodes.map((node) => ({ ...node, selected: false })),
        }));
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
      });
      await copyExternalImage();
      await page.keyboard.press("Control+v");
      const waitForPastedImage = (expectedCount) =>
        page.waitForFunction(async (count) => {
          const nodes = (
            await import("/src/store/useCanvasStore.ts")
          ).useCanvasStore.getState().nodes;
          return (
            nodes.length === count && nodes.at(-1).data.imageAsset?.assetId
          );
        }, expectedCount);
      await waitForPastedImage(baselineNodes + 1);
      // A selected, filled image accepts another external image as a new node.
      await copyExternalImage();
      await page.keyboard.press("Control+v");
      // Wait for both uploads to complete before testing the two history entries.
      await waitForPastedImage(baselineNodes + 2);
      await undo();
      await undo();
      assert.equal(await nodeCount(), baselineNodes);
      // Copying a canvas node must replace the previous external-image clipboard.
      await page.evaluate(async () => {
        const store = (await import("/src/store/useCanvasStore.ts"))
          .useCanvasStore;
        store.getState().selectNode(store.getState().nodes[0].id);
      });
      const uploadsBeforeNodeCopy = uploads.size;
      await page.keyboard.press("Control+c");
      await page.keyboard.press("Control+v");
      await page.waitForFunction(
        async (count) =>
          (
            await import("/src/store/useCanvasStore.ts")
          ).useCanvasStore.getState().nodes.length ===
          count + 1,
        baselineNodes,
      );
      assert.equal(uploads.size, uploadsBeforeNodeCopy);
      await undo();
      // The selected empty image card consumes the event exactly once.
      const emptyId = await page.evaluate(async () => {
        const store = (await import("/src/store/useCanvasStore.ts"))
          .useCanvasStore;
        const root = document.querySelector(".react-flow");
        const viewport = document.querySelector(".react-flow__viewport");
        const bounds = root.getBoundingClientRect();
        const matrix = new DOMMatrix(getComputedStyle(viewport).transform);
        const id = store.getState().addNodeByType(
          "generateNode",
          {
            x: (bounds.width / 2 - matrix.m41) / matrix.a,
            y: (bounds.height / 2 - matrix.m42) / matrix.a,
          },
          "exact",
        );
        store.getState().selectNode(id);
        return id;
      });
      await page.waitForSelector(`[data-testid="node-${emptyId}"]`);
      await copyExternalImage();
      await page.keyboard.press("Control+v");
      await page.waitForFunction(
        async (id) =>
          (await import("/src/store/useCanvasStore.ts")).useCanvasStore
            .getState()
            .nodes.find((node) => node.id === id)?.type === "imageNode",
        emptyId,
      );
      assert.equal(await nodeCount(), baselineNodes + 1);
      await page.evaluate(
        async (id) =>
          (await import("/src/store/useCanvasStore.ts")).useCanvasStore
            .getState()
            .deleteNode(id),
        emptyId,
      );
      await page.getByRole("button", { name: "素材库", exact: true }).click();
      await page.getByRole("tab", { name: "个人资产", exact: true }).click();
      await waitItems(60);
      await page.getByRole("button", { name: "管理资产", exact: true }).click();
      await page.waitForURL(`${browserUrl}/assets`);
      await waitItems(60);
      const uploadsBeforeHiddenPaste = uploads.size;
      await copyExternalImage();
      await page.keyboard.press("Control+v");
      await page.waitForTimeout(150);
      assert.equal(uploads.size, uploadsBeforeHiddenPaste);
      assert.equal(await nodeCount(), baselineNodes);
      await page
        .getByRole("searchbox", { name: "搜索资产名称", exact: true })
        .fill("没有这张图");
      await waitItems(0);
      await page.getByText("没有找到匹配的图片", { exact: true }).waitFor();
      // No active project: the pending insertion survives the floating picker closing.
      await page
        .getByRole("searchbox", { name: "搜索资产名称", exact: true })
        .fill("");
      await waitItems(60);
      await page.getByRole("button", { name: "返回画布", exact: true }).click();
      await page.evaluate(async () =>
        (
          await import("/src/store/useProjectStore.ts")
        ).useProjectStore.setState({ activeProjectId: null }),
      );
      await page.getByRole("button", { name: "素材库", exact: true }).click();
      await page.getByRole("tab", { name: "个人资产", exact: true }).click();
      await waitItems(60);
      await page
        .getByRole("button", { name: "查看 重命名后的成品.png", exact: true })
        .click();
      await page
        .getByRole("button", { name: "添加到画布", exact: true })
        .click();
      await page
        .getByRole("dialog", { name: "项目管理", exact: true })
        .waitFor();
      await page.keyboard.press("Escape");
      await page
        .getByRole("dialog", { name: "项目管理", exact: true })
        .waitFor({ state: "hidden" });
      assert.equal(
        await page.evaluate(
          async () =>
            (
              await import("/src/features/assetLibrary/runtime.ts")
            ).usePendingLibraryInsertion.getState().pending,
        ),
        null,
        "cancelling project selection must discard the pending insertion",
      );
      await page.getByRole("button", { name: "素材库", exact: true }).click();
      await page.getByRole("tab", { name: "个人资产", exact: true }).click();
      await waitItems(60);
      await page
        .getByRole("button", { name: "查看 重命名后的成品.png", exact: true })
        .click();
      await page
        .getByRole("button", { name: "添加到画布", exact: true })
        .click();
      await page.getByTestId(`project-open-${project.id}`).click();
      await page.waitForFunction(
        async () =>
          (
            await import("/src/store/useCanvasStore.ts")
          ).useCanvasStore.getState().nodes.length === 3,
      );
      await page.getByRole("button", { name: "素材库", exact: true }).click();
      await page.getByRole("tab", { name: "个人资产", exact: true }).click();
      await waitItems(60);
      await page.getByRole("button", { name: "管理资产", exact: true }).click();
      await page.waitForURL(`${browserUrl}/assets`);
      await waitItems(60);
      // Same mounted app, new trusted session: no old list/cache is displayed.
      userId = "77777777-7777-4777-8777-777777777777";
      await page.evaluate(async () =>
        (await import("/src/features/auth/useAuthStore.ts")).useAuthStore
          .getState()
          .checkSession({ silent: true }),
      );
      await page.getByText("这里还没有图片", { exact: true }).waitFor();
      await noOverflow();
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
      await browser.close();
    }
  },
);
