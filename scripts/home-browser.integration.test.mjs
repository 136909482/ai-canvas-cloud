import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { DEFAULT_SITE_CONFIG } from "@ai-canvas-cloud/contracts/site-config";
import { applyProjectGraphOperations } from "@ai-canvas-cloud/project-graph";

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

async function withHome(run, colorScheme = "dark") {
  const { chromium } = await import(pathToFileURL(playwright).href);
  const browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({
    viewport: { width: 1400, height: 945 },
    colorScheme,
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
    deletes: [],
    patches: [],
    patchProjects: [],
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
    if (path === "/auth/registration/email-code")
      return route.fulfill({ json: { ok: true, resendAfterSeconds: 60 } });
    if (path === "/auth/password/forgot" || path === "/auth/password/reset")
      return route.fulfill({ json: { ok: true } });
    if (
      path === "/auth/login" &&
      state.loginConflict &&
      !req.postDataJSON().force
    ) {
      return route.fulfill({
        status: 409,
        json: {
          error: { code: "ACTIVE_SESSION_EXISTS", message: "另一设备已登录" },
        },
      });
    }
    if (path === "/auth/register") {
      const { acceptedTermsAndPrivacy, emailVerificationCode } =
        req.postDataJSON();
      const expectedCode = state.site?.features
        .registrationEmailVerificationRequired
        ? "123456"
        : undefined;
      if (!acceptedTermsAndPrivacy || emailVerificationCode !== expectedCode)
        return fail(400);
    }
    if (path === "/auth/login" || path === "/auth/register")
      state.signedIn = true;
    if (path === "/auth/logout") {
      state.signedIn = false;
      return route.fulfill({ json: {} });
    }
    if (!state.signedIn) return fail(401);
    let json = {};
    if (["/auth/login", "/auth/register", "/auth/session"].includes(path))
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
      if (method === "DELETE" && path === "/projects/" + id) {
        state.deletes.push(id);
        if (workspace.role === "viewer") return fail(403);
        if (state.failDelete === id) return fail();
        state.items = state.items.filter((p) => p.id !== id);
        return route.fulfill({ json: { ok: true } });
      }
      json = { project: item };
      if (path.endsWith("/changes")) {
        json = {
          changes: [],
          version: item.version,
          sequence: item.lastSequence,
          hasMore: false,
        };
      }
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
          state.patchProjects.push(id);
          if (state.pausePatch) {
            const pause = state.pausePatch;
            state.pausePatch = null;
            await pause;
          }
          if (state.rejectPatch) return fail();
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
          Object.assign(
            graph,
            applyProjectGraphOperations(graph, body.operations),
          );
          item.version = graph.version;
          item.lastSequence = graph.sequence;
          item.nodeCount = graph.nodes.length;
          item.edgeCount = graph.edges.length;
          graphs.set(id, graph);
          if (state.losePatch) {
            state.losePatch = false;
            return fail();
          }
          json = { ...graph, updatedAt: stamp, applied: true };
        } else {
          state.reads.push(id);
          if (state.failGraphRead === id) {
            state.failGraphRead = null;
            return fail();
          }
          json = graph;
        }
      }
    }
    await route.fulfill({ json });
  });
  const go = (path = "/") => page.goto(new URL(path, base).href);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const login = async () => {
    const form = page.locator(".auth-modal__form");
    await form.locator('input[autocomplete="username"]').fill("tester");
    await form
      .locator('input[autocomplete="current-password"]')
      .fill("home-test-scenario");
    await form.locator(".auth-modal__submit").click();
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
    await run({ page, state, go, login, button, ready, workspace });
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

function withAutosave(run) {
  return withHome(async ({ page, state, go, ready, button }) => {
    state.signedIn = true;
    const [first, second] = state.items;
    const open = async (project) => {
      await go("/canvas?projectId=" + project.id);
      return ready();
    };
    const waitStatus = (kind) =>
      page
        .locator(
          `[data-testid="project-persistence-status"][data-status-kind="${kind}"]`,
        )
        .waitFor();
    const edit = (text, id) =>
      page.evaluate(
        async ({ text, id }) => {
          const { useCanvasStore } =
            await import("/src/store/useCanvasStore.ts");
          const canvas = useCanvasStore.getState();
          const target = id ?? canvas.addTextNode({ x: 210, y: 160 });
          canvas.updateNodeData(target, { text });
          return target;
        },
        { text, id },
      );
    await open(first);
    await waitStatus("synced");
    assert.equal(state.patches.length, 0);
    await run({
      page,
      state,
      first,
      second,
      ready,
      button,
      open,
      edit,
      waitStatus,
    });
    assert.ok(!state.requests.some((path) => path.endsWith("/checkpoints")));
  });
}

test(
  "canvas autosave coalesces edits and retains edits made while the first save is pending",
  options,
  () =>
    withAutosave(async ({ page, state, ready, edit, waitStatus }) => {
      const release = Promise.withResolvers();
      state.pausePatch = release.promise;
      try {
        const id = await edit("草稿");
        await Promise.all([
          page.waitForRequest(
            (request) =>
              request.method() === "PATCH" && request.url().endsWith("/graph"),
          ),
          edit("第一版", id).then(() => waitStatus("pending-autosave")),
        ]);
        await waitStatus("saving");
        await edit("第二版", id);
      } finally {
        release.resolve();
      }
      await waitStatus("auto-saved");
      assert.deepEqual(
        state.patches.map((batch) => batch.baseVersion),
        [0, 1],
      );
      assert.deepEqual(
        state.patches.map((batch) => batch.operations[0].node.data.text),
        ["第一版", "第二版"],
      );
      assert.ok(
        state.patches.every(
          (batch) => batch.idempotencyKey && batch.batchId && batch.clientId,
        ),
      );
      await page.reload();
      const { nodes } = await ready();
      assert.equal(nodes.length, 1);
      assert.equal(nodes[0].data.text, "第二版");
      assert.equal(state.patches.length, 2);
    }),
);

test(
  "canvas autosave persists edges and settled geometry with incremental operations",
  options,
  () =>
    withAutosave(async ({ page, state, ready, edit, waitStatus }) => {
      const source = await edit("素材说明");
      const target = await page.evaluate(async (source) => {
        const { useCanvasStore } = await import("/src/store/useCanvasStore.ts");
        const canvas = useCanvasStore.getState();
        const target = canvas.addGenerateNode({ x: 640, y: 180 });
        canvas.onConnect({
          source,
          target,
          sourceHandle: "output",
          targetHandle: "prompt",
        });
        return target;
      }, source);
      await waitStatus("auto-saved");
      assert.deepEqual(
        state.patches[0].operations.map((op) => op.type).sort(),
        ["upsertEdge", "upsertNode", "upsertNode"],
      );
      await page.evaluate(async (source) => {
        const { useCanvasStore } = await import("/src/store/useCanvasStore.ts");
        useCanvasStore.getState().onNodesChange([
          {
            type: "position",
            id: source,
            position: { x: 120, y: 150 },
            dragging: false,
          },
          {
            type: "dimensions",
            id: source,
            dimensions: { width: 310, height: 240 },
            resizing: false,
            setAttributes: true,
          },
        ]);
      }, source);
      await waitStatus("pending-autosave");
      await waitStatus("auto-saved");
      const changes = state.patches[1].operations;
      assert.deepEqual(
        changes.map((op) => op.node.id),
        [source],
      );
      assert.deepEqual(changes[0].node.size, { width: 310, height: 240 });
      await page.reload();
      const { nodes } = await ready();
      assert.equal(nodes.length, 2);
      assert.deepEqual(nodes.find((node) => node.id === source).position, {
        x: 120,
        y: 150,
      });
      await page.evaluate(
        async ({ source, target }) => {
          const { useCanvasStore } =
            await import("/src/store/useCanvasStore.ts");
          useCanvasStore.getState().deleteEdgesBySourceTarget(source, target);
        },
        { source, target },
      );
      await waitStatus("auto-saved");
      assert.ok(
        state.patches.at(-1).operations.some((op) => op.type === "deleteEdge"),
      );
    }),
);

test(
  "canvas autosave flushes the previous project on switching and before returning home",
  options,
  () =>
    withAutosave(async ({ page, state, first, second, open, edit, button }) => {
      await edit("切换前");
      await button(`当前项目：${first.name}，切换项目画布`).click();
      await page
        .getByRole("menuitem", { name: second.name, exact: true })
        .click();
      await button(`当前项目：${second.name}，切换项目画布`).waitFor();
      assert.deepEqual(state.patchProjects, [first.id]);
      await edit("返回前");
      await page.getByTestId("return-home-button").click();
      await page.waitForURL(new URL("/", base).href);
      assert.deepEqual(state.patchProjects, [first.id, second.id]);
      assert.equal((await open(first)).nodes[0].data.text, "切换前");
      assert.equal((await open(second)).nodes[0].data.text, "返回前");
    }),
);

test(
  "canvas autosave stays on the current canvas when loading another graph fails",
  options,
  () =>
    withAutosave(
      async ({
        page,
        state,
        first,
        second,
        open,
        ready,
        edit,
        button,
        waitStatus,
      }) => {
        // A second read would succeed. Falling back to a summary and saving it
        // would erase the target's existing node.
        await open(second);
        await edit("目标项目原有内容");
        await waitStatus("auto-saved");
        await open(first);
        await edit("当前项目改动");
        state.failGraphRead = second.id;
        await button(`当前项目：${first.name}，切换项目画布`).click();
        await page
          .getByRole("menuitem", { name: second.name, exact: true })
          .click();
        await page.getByText("项目切换失败", { exact: true }).first().waitFor();
        const current = await ready();
        assert.equal(current.id, first.id);
        assert.equal(current.nodes[0].data.text, "当前项目改动");
        assert.deepEqual(state.patchProjects, [second.id, first.id]);
        assert.equal(
          (await open(second)).nodes[0].data.text,
          "目标项目原有内容",
        );
      },
    ),
);

test(
  "canvas autosave keeps the final drag position when returning home immediately after mouseup",
  options,
  () =>
    withAutosave(async ({ page, state, first, open, edit, waitStatus }) => {
      const id = await edit("拖动后立即退出");
      await waitStatus("auto-saved");
      const original = state.patches[0].operations[0].node;
      const node = page.getByTestId(`node-${id}`);
      const scale = await node.evaluate(
        (el) => el.getBoundingClientRect().width / el.offsetWidth,
      );
      const handle = page.getByTestId(`text-body-${id}`);
      const body = await handle.boundingBox();
      const x = Math.round(body.x + body.width / 2);
      const y = Math.round(body.y + body.height / 2);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 80, y + 48, { steps: 6 });
      const live = await handle.boundingBox();
      assert.ok(live.x > body.x + 40 && live.y > body.y + 20);
      assert.equal(state.patches.length, 1);
      await page.mouse.up();
      // Navigate before the normal delayed drag commit can run.
      await page.getByTestId("return-home-button").click();
      await page.waitForURL(new URL("/", base).href);
      assert.deepEqual(state.patchProjects, [first.id, first.id]);
      const { position } = (await open(first)).nodes[0];
      for (const axis of ["x", "y"]) {
        const moved = (position[axis] - original.position[axis]) * scale;
        assert.ok(Math.abs(moved - (live[axis] - body[axis])) < 1);
      }
    }),
);

test("canvas autosave finishes the last edit before logging out", options, () =>
  withAutosave(async ({ page, state, button, edit, waitStatus }) => {
    const release = Promise.withResolvers();
    state.pausePatch = release.promise;
    try {
      await edit("退出前的最后修改");
      await button("用户菜单").click();
      await page.getByRole("menuitem", { name: "退出登录" }).click();
      await waitStatus("saving");
      assert.ok(!state.requests.includes("/auth/logout"));
    } finally {
      release.resolve();
    }
    await page.locator(".react-flow").waitFor({ state: "detached" });
    assert.equal(state.signedIn, false);
    assert.equal(state.patches.length, 1);
    assert.equal(
      state.patches[0].operations[0].node.data.text,
      "退出前的最后修改",
    );
  }),
);

test(
  "canvas autosave blocks navigation on failure and retries the original batch on reconnect",
  options,
  () =>
    withAutosave(async ({ page, state, edit, waitStatus, ready }) => {
      state.rejectPatch = true;
      await edit("断线后保留");
      await page.getByTestId("return-home-button").click();
      await waitStatus("error");
      assert.equal(new URL(page.url()).pathname, "/canvas");
      assert.equal((await ready()).nodes[0].data.text, "断线后保留");
      state.rejectPatch = false;
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await waitStatus("auto-saved");
      assert.equal(state.patches.length, 2);
      assert.deepEqual(state.patches[0], state.patches[1]);
    }),
);

test(
  "canvas autosave never replays a conflicting graph after reconnecting",
  options,
  () =>
    withAutosave(async ({ page, state, edit, waitStatus, ready }) => {
      state.concurrentEdit = true;
      await edit("本地修改");
      await waitStatus("error");
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await waitStatus("error");
      assert.equal((await ready()).nodes[0].data.text, "本地修改");
      assert.equal(state.patches.length, 1);
    }),
);

// This case also runs on the built site. Avoid Vite-only /src store imports.
for (const system of ["light", "dark"]) {
  test(
    `home auth keeps the ${system} field background on browser autofill`,
    options,
    () =>
      withHome(async ({ page, go }) => {
        await go("/auth/login");
        const dialog = page.locator(`.auth-modal[data-mode="${system}"]`);
        await dialog.getByRole("heading").click();
        const session = await page.context().newCDPSession(page);
        await session.send("DOM.enable");
        await session.send("CSS.enable");
        const { root } = await session.send("DOM.getDocument");
        for (const name of ["current-password", "username"]) {
          const selector = `.auth-modal input[autocomplete="${name}"]`;
          const input = page.locator(selector);
          const { nodeId } = await session.send("DOM.querySelector", {
            nodeId: root.nodeId,
            selector,
          });
          // Sample painted pixels away from text. Chromium keeps its own
          // computed background color even when the field covers it.
          const { x, y, width } = await input.boundingBox();
          const clip = { x: x + width - 40, y: y + 10, width: 12, height: 12 };
          const manual = await page.screenshot({ clip });
          await session.send("CSS.forcePseudoState", {
            nodeId,
            forcedPseudoClasses: ["autofill"],
          });
          assert.ok(await input.evaluate((el) => el.matches(":autofill")));
          const filled = await page.screenshot({ clip });
          assert.ok(
            filled.equals(manual),
            `${name} background changed on autofill`,
          );
        }
      }, system),
  );

  test(
    `home theme overrides a ${system} system across the entire page`,
    options,
    () =>
      withHome(async ({ page, state, go, button }) => {
        state.signedIn = true;
        state.site = { ...DEFAULT_SITE_CONFIG, themePreset: "system" };
        const checkTheme = async (mode) => {
          const dark = mode === "dark";
          await button(dark ? "切换到明亮模式" : "切换到暗黑模式").waitFor();
          const styles = await page
            .locator(`main[data-mode="${mode}"]`)
            .evaluate((home) => {
              const tools = home.querySelector(
                'section[aria-label="快速创作"]',
              );
              const cover = home.querySelector("picture img");
              return {
                background: getComputedStyle(home).backgroundColor,
                text: getComputedStyle(home).color,
                tools: getComputedStyle(tools).backgroundColor,
                footer: getComputedStyle(home.querySelector("footer")).color,
                cover: cover.getAttribute("src"),
              };
            });
          assert.equal(
            styles.background,
            dark ? "rgb(11, 12, 16)" : "rgb(247, 248, 252)",
          );
          assert.equal(
            styles.text,
            dark ? "rgb(247, 248, 253)" : "rgb(16, 24, 40)",
          );
          assert.equal(
            styles.footer,
            dark ? "rgb(172, 176, 188)" : "rgb(74, 86, 107)",
          );
          assert.ok(
            styles.tools.startsWith(
              dark ? "rgba(190, 205, 249," : "rgba(255, 255, 255,",
            ),
          );
          assert.match(styles.cover, dark ? /evening/ : /morning/);
        };
        await go();
        await checkTheme(system);
        await button(
          system === "light" ? "切换到暗黑模式" : "切换到明亮模式",
        ).click();
        const chosen = system === "light" ? "dark" : "light";
        await checkTheme(chosen);
        await page.setViewportSize({ width: 390, height: 844 });
        await page.reload();
        await checkTheme(chosen);
      }, system),
  );
}

test(
  "home auth follows light mode and completes verified registration on a narrow screen",
  options,
  () =>
    withHome(async ({ page, state, go, button }) => {
      state.site = {
        ...DEFAULT_SITE_CONFIG,
        features: {
          ...DEFAULT_SITE_CONFIG.features,
          registrationEmailVerificationRequired: true,
        },
      };
      await page.setViewportSize({ width: 360, height: 640 });
      await go();
      await button("切换到明亮模式").click();
      await page
        .locator("header")
        .getByRole("button", { name: /登录/ })
        .click();
      const dialog = page.locator('.auth-modal[data-mode="light"]');
      assert.equal(
        await dialog.evaluate((el) => getComputedStyle(el).colorScheme),
        "light",
      );
      await dialog.getByRole("button", { name: "注册", exact: true }).click();
      await dialog.locator('input[autocomplete="new-password"]').waitFor();
      const compactLayout = await dialog
        .locator(".auth-modal__submit")
        .boundingBox();
      assert.ok(compactLayout && compactLayout.y + compactLayout.height <= 640);
      await dialog
        .locator('input[autocomplete="email"]')
        .fill("qa@example.test");
      await dialog.locator('input[autocomplete="username"]').fill("tester");
      await dialog
        .getByRole("button", { name: /发送验证码|获取验证码/ })
        .click();
      await dialog.getByRole("button", { name: /秒后重发/ }).waitFor();
      await dialog
        .locator('input[autocomplete="one-time-code"]')
        .fill("123456");
      await dialog
        .locator('input[autocomplete="new-password"]')
        .fill("home-test-scenario");
      await dialog.getByRole("link", { name: /用户协议/ }).waitFor();
      await dialog.getByRole("link", { name: /隐私政策/ }).waitFor();
      assert.ok(
        await dialog.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return (
            rect.left >= 0 &&
            rect.right <= innerWidth &&
            el.scrollWidth <= el.clientWidth
          );
        }),
      );
      const submit = dialog.locator(".auth-modal__submit");
      assert.ok(await submit.evaluate((el) => el.disabled));
      await dialog.getByRole("checkbox").check();
      await submit.click();
      await button("账号菜单").waitFor();
      assert.equal(
        state.requests.filter((r) => r === "/auth/registration/email-code")
          .length,
        1,
      );
    }),
);

test(
  "home auth skips the code field when email verification is disabled",
  options,
  () =>
    withHome(async ({ page, state, go, button }) => {
      state.site = {
        ...DEFAULT_SITE_CONFIG,
        features: {
          ...DEFAULT_SITE_CONFIG.features,
          registrationEmailVerificationRequired: false,
        },
      };
      await go("/auth/login");
      await button("注册").click();
      const dialog = page.getByRole("dialog");
      await dialog.locator('input[autocomplete="username"]').fill("tester");
      await dialog
        .locator('input[autocomplete="email"]')
        .fill("qa@example.test");
      assert.equal(
        await dialog.locator('input[autocomplete="one-time-code"]').count(),
        0,
      );
      await dialog
        .locator('input[autocomplete="new-password"]')
        .fill("home-test-scenario");
      await dialog.getByRole("checkbox").check();
      await dialog.locator(".auth-modal__submit").click();
      await button("账号菜单").waitFor();
      assert.equal(
        state.requests.includes("/auth/registration/email-code"),
        false,
      );
    }),
);

test(
  "home auth keeps password fields private and requires confirmation on a second device",
  options,
  () =>
    withHome(async ({ page, state, go, login, button }) => {
      state.loginConflict = true;
      await go("/auth/login");
      const dialog = page.getByRole("dialog");
      const password = dialog.locator('input[autocomplete="current-password"]');
      await dialog.locator('input[autocomplete="username"]').fill("tester");
      await page.keyboard.press("Tab");
      assert.ok(await password.evaluate((el) => el === document.activeElement));
      await password.fill("home-test-scenario");
      await button("显示密码").click();
      assert.equal(await password.getAttribute("type"), "text");
      await button("注册").click();
      const newPassword = dialog.locator('input[autocomplete="new-password"]');
      assert.equal(await newPassword.inputValue(), "");
      assert.equal(await newPassword.getAttribute("type"), "password");
      await dialog.getByRole("button", { name: "登录", exact: true }).click();
      await login();
      await button("取消").click();
      assert.equal(state.signedIn, false);
      await dialog.locator(".auth-modal__submit").click();
      await button("继续登录").click();
      await button("账号菜单").waitFor();
      assert.equal(state.signedIn, true);
    }),
);

test(
  "home auth keeps dark mode from sign-in through password recovery and back",
  options,
  () =>
    withHome(async ({ page, go, button }) => {
      await go();
      await button("切换到暗黑模式").click();
      await page
        .locator("header")
        .getByRole("button", { name: /登录/ })
        .click();
      const dialog = page.locator('.auth-modal[data-mode="dark"]');
      assert.equal(
        await dialog.evaluate((el) => getComputedStyle(el).colorScheme),
        "dark",
      );
      await dialog.getByRole("button", { name: /忘记密码/ }).click();
      await dialog
        .locator('input[autocomplete="email"]')
        .fill("qa@example.test");
      await dialog.locator(".auth-modal__submit").click();
      await dialog.locator('input[autocomplete="one-time-code"]').waitFor();
      assert.equal(
        await dialog.locator('input[autocomplete="new-password"]').count(),
        2,
      );
      await dialog.getByRole("button", { name: "返回登录" }).click();
      await dialog.locator('input[autocomplete="current-password"]').waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    }, "light"),
);

test(
  "home auth verifies matching new passwords before returning to sign-in",
  options,
  () =>
    withHome(async ({ page, state, go }) => {
      await go("/auth/reset-password");
      const dialog = page.getByRole("dialog");
      await dialog
        .locator('input[autocomplete="email"]')
        .fill("qa@example.test");
      await dialog
        .locator('input[autocomplete="one-time-code"]')
        .fill("123456");
      const inputs = dialog.locator('input[autocomplete="new-password"]');
      await inputs.first().fill("home-test-scenario");
      await inputs.last().fill("home-test-mismatch");
      await dialog.locator(".auth-modal__submit").click();
      await dialog.getByText("两次输入的新密码不一致").waitFor();
      assert.equal(state.requests.includes("/auth/password/reset"), false);
      await inputs.last().fill("home-test-scenario");
      await dialog.locator(".auth-modal__submit").click();
      await dialog.getByText(/密码已重置/).waitFor();
      assert.equal(
        await dialog
          .locator('input[autocomplete="current-password"]')
          .inputValue(),
        "",
      );
      assert.equal(
        state.requests.filter((p) => p === "/auth/password/reset").length,
        1,
      );
    }),
);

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
  "home previews share signed thumbnails, handle missing images and never fetch graphs",
  options,
  () =>
    withHome(async ({ page, state, go }) => {
      state.signedIn = true;
      const shared = randomUUID();
      const broken = randomUUID();
      state.items = [
        { ...project("空白画布"), previewNodes: [] },
        ...[shared, shared, broken].map((assetId, index) => ({
          ...project("图片画布 " + index),
          nodeCount: 1,
          previewNodes: [
            {
              id: randomUUID(),
              nodeType: "imageNode",
              x: 10,
              y: 20,
              width: 320,
              height: 180,
              assetId,
            },
          ],
        })),
      ];
      const signed = (id) => new URL(`/qa-preview/${id}?signed=1`, base).href;
      const lookups = [];
      await page.route("**/api/v1/assets/*/url", (route) => {
        const { pathname } = new URL(route.request().url());
        const assetId = pathname.split("/").at(-2);
        lookups.push(assetId);
        return route.fulfill({
          json: {
            assetId,
            url: signed(assetId),
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        });
      });
      await page.route("**/qa-preview/**", (route) =>
        route.request().url() === signed(shared)
          ? route.fulfill({
              contentType: "image/svg+xml",
              body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>',
            })
          : route.fulfill({ status: 404 }),
      );
      const [list] = await Promise.all([
        page.waitForRequest(
          (req) => new URL(req.url()).pathname === "/api/v1/projects",
        ),
        page.waitForResponse((res) => res.url() === signed(broken)),
        go("/#projects"),
      ]);
      assert.equal(new URL(list.url()).searchParams.get("includePreview"), "1");
      const cards = page.locator('a[href^="/canvas?projectId="]');
      assert.equal(await cards.nth(0).locator("img").count(), 0);
      const card = cards.nth(1);
      const [cover, title, details] = await Promise.all(
        ["div", "strong", "small"].map((tag) =>
          card.locator(`:scope > ${tag}`).boundingBox(),
        ),
      );
      assert.ok(cover && title && details);
      assert.ok(Math.abs(cover.width / cover.height - 1.68) < 0.01);
      assert.ok(title.y >= cover.y + cover.height);
      assert.ok(details.y >= title.y + title.height);
      for (const i of [1, 2]) {
        const image = cards.nth(i).locator("img");
        const src = await image.evaluate(async (img) => {
          await img.decode();
          return img.currentSrc;
        });
        assert.equal(src, signed(shared));
      }
      await cards.nth(3).locator("img").waitFor({ state: "detached" });
      await cards.nth(3).locator(":scope > div span svg").waitFor();
      assert.deepEqual(lookups.sort(), [shared, broken].sort());
      assert.ok(!state.requests.some((path) => path.endsWith("/graph")));
      await page.setViewportSize({ width: 390, height: 844 });
      const meta = card.locator("small");
      assert.match(await meta.innerText(), /1 个节点/);
      assert.ok(await meta.evaluate((el) => el.scrollWidth <= el.clientWidth));
    }),
);

test(
  "home projects require confirmation before deleting an individual canvas",
  options,
  () =>
    withHome(async ({ page, state, go, button }) => {
      state.signedIn = true;
      const item = project("风景习作");
      state.items = [item];
      await go("/#projects");
      const card = page.getByRole("link", { name: /风景习作/ });
      const remove = button("删除项目「风景习作」");
      const dialog = page.getByRole("dialog");
      await card.hover();
      await remove.click();
      assert.match(await dialog.innerText(), /风景习作/);
      await button("取消").click();
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(state.deletes, []);
      await card.hover();
      await remove.click();
      await button("确认删除").click();
      await page.getByText(/还没有项目/).waitFor();
      assert.equal(await card.count(), 0);
      assert.deepEqual(state.deletes, [item.id]);
      assert.deepEqual(state.reads, []);
    }),
);

test(
  "home projects keep cross-page selections and retry only failed deletions",
  options,
  () =>
    withHome(async ({ page, state, go, button }) => {
      state.signedIn = true;
      const first = state.items[0];
      const last = state.items.at(-1);
      await page.setViewportSize({ width: 390, height: 844 });
      await go("/#projects");
      const checked = page.getByRole("checkbox", { checked: true });
      const lastCard = page.getByRole("checkbox", { name: /画册 25/ });
      await button("多选").click();
      assert.ok(await button("删除所选").isDisabled());
      await button("全选已加载").click();
      assert.equal(await checked.count(), 24);
      await button("取消全选").click();
      assert.equal(await checked.count(), 0);
      await page.getByRole("checkbox").first().click();
      await button("加载更多").click();
      await lastCard.waitFor();
      assert.equal(await checked.count(), 1);
      await lastCard.click();
      await button("删除所选").click();
      const dialog = page.getByRole("dialog");
      assert.match(await dialog.innerText(), /2\s*个项目/);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(state.deletes, []);
      assert.equal(await checked.count(), 2);
      state.failDelete = last.id;
      await button("删除所选").click();
      await button("确认删除").click();
      await page.getByRole("alert").waitFor();
      assert.deepEqual(state.deletes, [first.id, last.id]);
      assert.equal(await checked.count(), 1);
      assert.ok(await lastCard.isChecked());
      state.failDelete = null;
      await button("删除所选").click();
      await button("确认删除").click();
      await button("多选").waitFor();
      assert.deepEqual(state.deletes, [first.id, last.id, last.id]);
      assert.equal(
        await page.locator('a[href^="/canvas?projectId="]').count(),
        23,
      );
      await button("多选").click();
      await button("全选").click();
      assert.equal(await checked.count(), 23);
      await button("退出多选").click();
      await button("多选").waitFor();
      assert.equal(state.deletes.length, 3);
      assert.deepEqual(state.reads, []);
    }),
);

test(
  "home projects stop on permission loss and refill a deleted page without selecting more",
  options,
  () =>
    withHome(async ({ page, state, go, button, workspace }) => {
      state.signedIn = true;
      const ids = state.items.map((item) => item.id);
      await go("/#projects");
      await button("多选").click();
      await button("全选已加载").click();
      await button("删除所选").click();
      // Permission changed after rendering the confirmation dialog.
      workspace.role = "viewer";
      await button("确认删除").click();
      await page.getByRole("alert").waitFor();
      assert.deepEqual(state.deletes, [ids[0]]);
      assert.equal(
        await page.getByRole("checkbox", { checked: true }).count(),
        24,
      );
      workspace.role = "owner";
      await button("删除所选").click();
      await button("确认删除").click();
      await page.getByRole("link", { name: /画册 25/ }).waitFor();
      assert.deepEqual(state.deletes.slice(1), ids.slice(0, 24));
      assert.deepEqual(
        state.items.map((item) => item.id),
        [ids[24]],
      );
      assert.equal(await page.getByRole("checkbox").count(), 0);
    }),
);

test(
  "home projects hide deletion controls in recent projects and for viewers",
  options,
  () =>
    withHome(async ({ page, state, go, button, workspace }) => {
      state.signedIn = true;
      const checkReadOnly = async () => {
        await page.locator('a[href^="/canvas?projectId="]').first().hover();
        assert.equal(await button("多选").count(), 0);
        assert.equal(await button("删除项目「画册 1」").count(), 0);
      };
      await go("/#recent");
      await checkReadOnly();
      workspace.role = "viewer";
      await go("/#projects");
      await page.reload();
      await checkReadOnly();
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
      await page.getByRole("dialog").getByText("试着画一幅画").waitFor();
      assert.equal(state.requests.includes("/community/posts"), false);
      await login();
      await page.getByRole("heading", { name: "社区灵感" }).waitFor();
      await page.waitForURL(new URL("/community", base).href);
      // The header is interactive before the community module or its feed arrives.
      await page.getByText("暂无公开作品").waitFor();
      await page.getByText("返回首页").click();
      await button("账号菜单").waitFor();
      assert.ok(state.requests.includes("/community/posts"));
      assert.equal(state.requests.includes("/projects"), false);
    }),
);

async function mockCommunity(page, state) {
  state.signedIn = true;
  const posts = [60, 145, 120, 150, 130, 300, 90].map((height, index) => ({
    id: randomUUID(),
    title: "习作 " + (index + 1),
    publicNickname: "作者",
    tags: [index === 0 ? "插画" : "摄影"],
    publishedAt: stamp,
    imageUrl: new URL("/qa-community/" + height, base).href,
  }));
  await page.route("**/qa-community/*", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="${route.request().url().split("/").at(-1)}"/>`,
    }),
  );
  await page.route("**/api/v1/community/posts**", async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (!pathname.endsWith("/posts")) {
      const post = posts.find((item) => pathname.endsWith("/" + item.id));
      return route.fulfill({ json: { post } });
    }
    if (state.pauseCommunity) await state.pauseCommunity;
    const tag = searchParams.get("tag");
    const cursor = searchParams.get("cursor");
    const items = tag
      ? posts.filter((item) => item.tags.includes(tag))
      : cursor === "next"
        ? posts.slice(5) // A repeated boundary item must appear only once.
        : posts.slice(0, 6);
    return route.fulfill({
      json: { items, nextCursor: tag || cursor ? null : "next" },
    });
  });
  return posts;
}

test(
  "community navigation keeps the page shell during a slow feed and follows browser history",
  options,
  () =>
    withHome(async ({ page, state, go, button }) => {
      const [first] = await mockCommunity(page, state);
      const nav = page.getByRole("navigation", { name: "主导航" });
      const community = nav.getByRole("button", { name: /社区/ });
      const home = new URL("/", base).href;
      const feed = new URL("/community", base).href;
      await go();
      await button("账号菜单").waitFor();
      // A document reload loses this marker. Observe even short-lived fallbacks
      // that could disappear before the delayed feed request starts.
      await page.evaluate(() => {
        window.communityShellStayedVisible = true;
        new MutationObserver(() => {
          if (
            !document.querySelector("nav") ||
            document.body.textContent.includes("正在加载社区")
          )
            window.communityShellStayedVisible = false;
        }).observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true,
        });
      });
      const release = Promise.withResolvers();
      state.pauseCommunity = release.promise;
      try {
        await Promise.all([
          page.waitForRequest("**/api/v1/community/posts**"),
          community.click(),
        ]);
        await page.waitForURL(feed);
        await page.getByRole("heading", { name: "社区灵感" }).waitFor();
        await nav.waitFor();
        await page.getByRole("textbox", { name: "搜索标题" }).waitFor();
        await page.getByRole("textbox", { name: "筛选标签" }).waitFor();
        await page.getByRole("status", { name: "正在加载作品" }).waitFor();
        assert.equal(await button(first.title).count(), 0);
        assert.equal(
          await page.evaluate(() => window.communityShellStayedVisible),
          true,
        );
        await button("返回首页").click();
        await page.waitForURL(home);
        await button("精选灵感").waitFor();
      } finally {
        release.resolve();
      }
      await community.click();
      await button(first.title).waitFor();
      assert.equal(
        await page.getByRole("status", { name: "正在加载作品" }).count(),
        0,
      );
      await page.evaluate(() => history.back());
      await page.waitForURL(home);
      await button("精选灵感").waitFor();
      await page.evaluate(() => history.forward());
      await page.waitForURL(feed);
      await button(first.title).waitFor();
      await nav.getByRole("button", { name: /项目/ }).click();
      await page.waitForURL(new URL("/#projects", base).href);
      await page.getByRole("heading", { name: "我的项目" }).waitFor();
      assert.equal(
        await page.evaluate(() => window.communityShellStayedVisible),
        true,
      );
    }),
);

test(
  "community fills the shortest column, filters from a tag and repacks into two mobile columns",
  options,
  () =>
    withHome(async ({ page, state, go, button }) => {
      const posts = await mockCommunity(page, state);
      await go("/community");
      const cards = page.locator("article");
      await button(posts[5].title).waitFor();
      const columns = async () =>
        page.evaluate(async () => {
          const cards = Array.from(document.querySelectorAll("article"));
          await Promise.all(
            cards.map((card) => card.querySelector("img").decode()),
          );
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          const boxes = cards.map((card) => card.getBoundingClientRect());
          const firstRow = boxes.filter(
            (box) => Math.abs(box.y - boxes[0].y) < 1,
          );
          const next = boxes[firstRow.length];
          return {
            count: firstRow.length,
            fillsGap:
              next?.x === boxes[0].x &&
              next.y >= boxes[0].bottom - 1 &&
              next.y < boxes[1].bottom,
            fits: document.documentElement.scrollWidth <= innerWidth,
          };
        });
      const desktop = await columns();
      assert.ok(desktop.count >= 3 && desktop.fillsGap && desktop.fits);
      await button("加载更多").click();
      await button(posts[6].title).waitFor();
      assert.equal(await cards.count(), posts.length);
      await cards.first().getByRole("button", { name: "#插画" }).click();
      await button(posts[1].title).waitFor({ state: "detached" });
      await button(posts[0].title).waitFor();
      assert.equal(await cards.count(), 1);
      assert.equal(await page.getByRole("dialog").count(), 0);
      await button("清空筛选").click();
      await button(posts[5].title).waitFor();
      assert.equal(await cards.count(), 6);
      await page.setViewportSize({ width: 390, height: 844 });
      assert.deepEqual(await columns(), {
        count: 2,
        fillsGap: true,
        fits: true,
      });
    }),
);

test(
  "community keeps a long image within the viewer width, supports keyboard navigation and dismisses on the backdrop",
  options,
  () =>
    withHome(async ({ page, state, go, button }) => {
      const posts = await mockCommunity(page, state);
      await go("/community");
      const dialog = page.getByRole("dialog");
      await button(posts[4].title).click();
      await button("下一张").click();
      await dialog.getByText(posts[5].title).waitFor();
      await dialog.locator("img").evaluate((image) => image.decode());
      await button("放大图片").click();
      const zoom = await button("缩小图片").evaluate((image) => {
        const stage = image.parentElement;
        return (
          stage.scrollWidth === stage.clientWidth &&
          stage.scrollHeight > stage.clientHeight
        );
      });
      assert.equal(zoom, true);
      await page.keyboard.press("ArrowLeft");
      await dialog.getByText(posts[4].title).waitFor();
      await button("放大图片").waitFor();
      await page.mouse.click(8, 8);
      await dialog.waitFor({ state: "hidden" });
      assert.equal(
        await button(posts[4].title).evaluate(
          (node) => document.activeElement === node,
        ),
        true,
      );
    }),
);

test(
  "community previews immediately, ignores a closed request and opens a deep link outside the first page",
  options,
  () =>
    withHome(async ({ page, state, go, button }) => {
      const [first, second, ...others] = await mockCommunity(page, state);
      const dialog = page.getByRole("dialog");
      const heading = (post) =>
        dialog.getByRole("heading", { name: post.title });
      const pending = Promise.withResolvers();
      const path = "/api/v1/community/posts/" + first.id;
      await page.route("**" + path, (route) => pending.resolve(route));
      await go("/community");
      await Promise.all([
        page.waitForRequest((request) => request.url().endsWith(path)),
        button(first.title).click(),
      ]);
      await heading(first).waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await button(second.title).click();
      await heading(second).waitFor();
      await (await pending.promise).fulfill({ json: { post: first } });
      await dialog.locator("img").evaluate((image) => image.decode());
      assert.equal(await dialog.getByRole("heading").innerText(), second.title);
      await dialog.getByRole("button", { name: "关闭" }).click();
      await dialog.waitFor({ state: "hidden" });
      const linked = others.at(-1);
      await go("/community?postId=" + linked.id);
      await heading(linked).waitFor();
      assert.equal(new URL(page.url()).searchParams.has("postId"), false);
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
