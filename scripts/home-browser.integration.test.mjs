import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { DEFAULT_SITE_CONFIG } from "@ai-canvas-cloud/contracts/site-config";

const base = process.env.CANVAS_BROWSER_URL;
const playwright = process.env.BROWSER_TEST_PLAYWRIGHT_MODULE;
const executablePath = process.env.BROWSER_TEST_EXECUTABLE;
const options = {
  skip:
    base && playwright && executablePath
      ? false
      : "CANVAS_BROWSER_URL, BROWSER_TEST_PLAYWRIGHT_MODULE and BROWSER_TEST_EXECUTABLE are required",
  timeout: 100_000,
};

const stamp = "2026-12-01T00:00:00.000Z";
function project(name, id = randomUUID()) {
  return {
    id,
    name,
    version: 0,
    lastSequence: 0,
    nodeCount: 0,
    edgeCount: 0,
    archivedAt: null,
    updatedAt: stamp,
    createdAt: stamp,
  };
}

async function withHome(run) {
  const { chromium } = await import(pathToFileURL(playwright).href);
  const browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({
    viewport: { width: 1400, height: 945 },
    colorScheme: "dark",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(12_000);
  const state = {
    signedIn: false,
    loseCreate: false,
    losePatch: false,
    failList: false,
    creates: [],
    patches: [],
    reads: [],
    requests: [],
    items: Array.from({ length: 25 }, (_, i) => project("画册 " + (i + 1))),
  };
  const graphs = new Map();
  const workspace = {
    id: randomUUID(),
    type: "personal",
    name: "个人空间",
    role: "owner",
    status: "active",
    planKey: "free",
  };
  const user = {
    id: randomUUID(),
    username: "tester",
    email: "qa@example.test",
    userNumber: 1,
    status: "active",
    emailVerified: true,
  };
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const { pathname, searchParams } = new URL(req.url());
    const path = pathname.replace("/api/v1", "");
    const method = req.method();
    state.requests.push(path);
    const fail = (status = 503) =>
      route.fulfill({ status, json: { error: { message: "测试请求失败" } } });
    if (path === "/site-config")
      return state.site
        ? route.fulfill({
            json: {
              etag: "qa",
              config: state.site,
              assets: { logo: null, favicon: null },
            },
          })
        : fail();
    if (path === "/auth/login") state.signedIn = true;
    if (path === "/auth/logout") {
      state.signedIn = false;
      return route.fulfill({ json: {} });
    }
    if (!state.signedIn) return fail(401);
    let json = {};
    if (path === "/auth/login" || path === "/auth/session")
      json = { user, workspace };
    else if (path === "/workspaces/current") json = { workspace };
    else if (path === "/settings")
      json = { settings: { autosaveIntervalMs: 60000 } };
    else if (path === "/announcements" || path === "/community/posts")
      json = { items: [], nextCursor: null };
    else if (path === "/credits")
      json = { available: 0, reserved: 0, updatedAt: stamp };
    else if (path === "/official-models/health")
      json = { asOf: stamp, models: [] };
    else if (path === "/projects" && method === "POST") {
      const body = req.postDataJSON();
      state.creates.push(body);
      let item = state.items.find((p) => p.id === body.id);
      if (!item) {
        item = project(body.name, body.id);
        state.items.push(item);
      }
      if (state.loseCreate) {
        state.loseCreate = false;
        return fail();
      }
      json = { project: item };
    } else if (path === "/projects") {
      if (state.failList) {
        state.failList = false;
        return fail();
      }
      const start = Number(searchParams.get("cursor") ?? 0);
      const end = start + Number(searchParams.get("limit"));
      const items =
        searchParams.get("status") === "archived" ? [] : state.items;
      json = {
        projects: items.slice(start, end),
        nextCursor: end < items.length ? String(end) : null,
      };
    } else if (path.startsWith("/projects/")) {
      const id = path.split("/")[2];
      const item = state.items.find((p) => p.id === id);
      if (!item) return fail(404);
      json = { project: item };
      if (path.endsWith("/graph")) {
        const graph = graphs.get(id) ?? {
          projectId: id,
          version: 0,
          sequence: 0,
          nodes: [],
          edges: [],
        };
        if (method === "PATCH") {
          const body = req.postDataJSON();
          state.patches.push(body);
          if (state.concurrentEdit) {
            state.concurrentEdit = false;
            graph.version =
              graph.sequence =
              item.version =
              item.lastSequence =
                2;
            graphs.set(id, graph);
            return route.fulfill({
              status: 409,
              json: {
                error: { code: "PROJECT_VERSION_CONFLICT", message: "已更新" },
              },
            });
          }
          if (graph.version !== body.baseVersion) return fail(409);
          graph.nodes = body.operations
            .filter((o) => o.type === "upsertNode")
            .map((o) => o.node);
          graph.sequence++;
          graph.version++;
          item.version = graph.version;
          item.lastSequence = graph.sequence;
          item.nodeCount = graph.nodes.length;
          graphs.set(id, graph);
          if (state.losePatch) {
            state.losePatch = false;
            return fail();
          }
          json = { ...graph, updatedAt: stamp, applied: true };
        } else {
          state.reads.push(id);
          json = graph;
        }
      }
    }
    await route.fulfill({ json });
  });
  const go = (path = "/") => page.goto(new URL(path, base).href);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const login = async () => {
    await page.getByPlaceholder("用户名或 you@example.com").fill("tester");
    await page.getByPlaceholder("至少 10 个字符").fill("home-test-scenario");
    await page.locator(".auth-modal__submit").click();
  };
  const ready = async () => {
    await page.locator(".react-flow").waitFor();
    return page.evaluate(async () => {
      const { useCanvasStore } = await import("/src/store/useCanvasStore.ts");
      const { useProjectStore } = await import("/src/store/useProjectStore.ts");
      return {
        id: useProjectStore.getState().activeProjectId,
        nodes: useCanvasStore.getState().nodes,
      };
    });
  };
  try {
    await run({ page, state, go, login, button, ready });
    assert.deepEqual(errors, []);
    assert.ok(
      !state.requests.some(
        (p) =>
          p.startsWith("/assets/") || p.startsWith("/official-generation/"),
      ),
    );
  } finally {
    await browser.close();
  }
}

test(
  "home keeps guest examples public, cancels sign-in actions and opens only the selected project",
  options,
  () =>
    withHome(async ({ page, state, go, button, login, ready }) => {
      await go("/home");
      await button("换一组作品").click();
      await button("云端漫游").click();
      await page
        .getByRole("dialog")
        .getByText(/镜头从山顶/)
        .waitFor();
      await button("用此提示词创作").click();
      await button("关闭").click();
      await button("切换到明亮模式").click();
      assert.deepEqual([...new Set(state.requests)].sort(), [
        "/auth/session",
        "/site-config",
      ]);
      await page
        .locator("header")
        .getByRole("button", { name: /登录/ })
        .click();
      await login();
      await button("账号菜单").waitFor();
      assert.equal(state.creates.length, 0);
      assert.equal(state.requests.includes("/projects"), false);
      await button("最近项目").click();
      const projects = page.locator('a[href^="/canvas?projectId="]');
      await projects.nth(3).waitFor();
      assert.equal(await projects.count(), 4);
      state.failList = true;
      await button("查看全部").click();
      await button("重试").click();
      await button("加载更多").click();
      await projects.nth(24).waitFor();
      assert.equal(state.reads.length, 0);
      assert.equal(
        await page.evaluate(() =>
          performance
            .getEntriesByType("resource")
            .some((r) =>
              /AuthenticatedApp\.tsx|useProjectStore\.ts/.test(r.name),
            ),
        ),
        false,
      );
      await projects.nth(24).click();
      assert.equal((await ready()).id, state.items[24].id);
      assert.deepEqual(state.reads, [state.items[24].id]);
      await go("/canvas/?projectId=" + randomUUID());
      await page.getByText("项目加载遇到问题").waitFor();
      assert.equal(state.reads.length, 1);
      await page.getByText("返回我的项目").click();
      await button("切换到暗黑模式").waitFor();
      await button("账号菜单").click();
      await button("退出登录").click();
      await button("登录后查看项目").waitFor();
      assert.equal(await projects.count(), 0);
    }),
);

test(
  "home resumes an example after login and tolerates lost create and graph responses",
  options,
  () =>
    withHome(async ({ page, state, go, button, login, ready }) => {
      await go();
      await button("深海入梦").click();
      const prompt = await page.getByRole("dialog").locator("p").innerText();
      await button("用此提示词创作").click();
      state.loseCreate = state.losePatch = true;
      await login();
      await button("重试").click();
      await button("重新加载项目").click();
      const { id, nodes } = await ready();
      assert.equal(state.creates.length, 2);
      assert.deepEqual(state.creates[0], state.creates[1]);
      assert.equal(id, state.creates[0].id);
      assert.equal(state.patches.length, 1);
      assert.equal(state.patches[0].baseVersion, 0);
      assert.ok(state.patches[0].idempotencyKey);
      assert.equal(nodes.length, 1);
      assert.equal(nodes[0].type, "generateNode");
      assert.equal(nodes[0].data.prompt, prompt);
      assert.ok(nodes[0].selected);
      await page.reload();
      assert.equal((await ready()).nodes.length, 1);
      assert.equal(state.patches.length, 1);
      assert.equal(
        await page.evaluate(() =>
          Object.keys(sessionStorage).some((key) =>
            key.startsWith("ai-canvas-launch:"),
          ),
        ),
        false,
      );
    }),
);

test(
  "home tools create separate editable projects once and never start a generation",
  options,
  () =>
    withHome(async ({ page, state, go, button, ready }) => {
      state.signedIn = true;
      for (const [label, type] of [
        ["新建画布", null],
        ["生成图片", "generateNode"],
        ["生成视频", "videoGenerateNode"],
        ["全景图片", "panoramaNode"],
        ["文本分割", "inlineTextSplitterNode"],
        ["云端漫游", "videoGenerateNode"],
      ]) {
        await go();
        const n = state.creates.length;
        if (label === "云端漫游") {
          await button("查看全部").click();
          await button(label).click();
          await button("用此提示词创作").click();
        } else
          await button(label).evaluate((b) => {
            b.click();
            b.click();
          });
        const { id, nodes } = await ready();
        assert.equal(state.creates.length, n + 1);
        assert.equal(id, state.creates[n].id);
        assert.equal(state.patches.length, n);
        assert.equal(nodes.length, type ? 1 : 0);
        if (type) {
          assert.equal(nodes[0].type, type);
          assert.ok(nodes[0].selected);
          assert.equal(nodes[0].data.status === "generating", false);
          if (label === "云端漫游")
            assert.match(nodes[0].data.prompt, /镜头从山顶/);
        }
      }
      assert.equal(new Set(state.creates.map((p) => p.id)).size, 6);
    }),
);
test(
  "home respects the published brand, keeps the real community private and resumes it after login",
  options,
  () =>
    withHome(async ({ state, go, page, button, login }) => {
      state.site = {
        ...DEFAULT_SITE_CONFIG,
        siteName: "品牌测试",
        shortName: "演示",
        themePreset: "light",
        home: {
          ...DEFAULT_SITE_CONFIG.home,
          headline: "试着画一幅画",
          primaryActionLabel: "创建作品",
        },
        features: {
          ...DEFAULT_SITE_CONFIG.features,
          registrationEnabled: false,
        },
      };
      await go();
      await button("演示 首页").waitFor();
      assert.equal(await page.title(), "品牌测试");
      await button("切换到暗黑模式").waitFor();
      await button("创建作品").waitFor();
      await page.getByRole("heading", { name: "试着画一幅画" }).waitFor();
      await page.locator("nav").getByRole("button", { name: /社区/ }).click();
      await page.getByRole("dialog").waitFor();
      assert.equal(await page.locator(".auth-mode-switch").count(), 0);
      assert.equal(state.requests.includes("/community/posts"), false);
      await login();
      await page.getByRole("heading", { name: "社区灵感" }).waitFor();
      await page.waitForURL(new URL("/community", base).href);
      await page.getByText("返回首页").click();
      await button("账号菜单").waitFor();
      assert.ok(state.requests.includes("/community/posts"));
      assert.equal(state.requests.includes("/projects"), false);
    }),
);

test(
  "a concurrent edit prevents automatic starter replay even if the graph is empty again",
  options,
  () =>
    withHome(async ({ state, go, button, ready }) => {
      state.signedIn = true;
      state.concurrentEdit = true;
      await go();
      await button("生成图片").click();
      await button("重新加载项目").click();
      const { id, nodes } = await ready();
      assert.equal(id, state.creates[0].id);
      assert.deepEqual(nodes, []);
      assert.equal(state.creates.length, 1);
      assert.equal(state.patches.length, 1);
      assert.ok(!state.requests.some((p) => p.includes("/changes")));
    }),
);
