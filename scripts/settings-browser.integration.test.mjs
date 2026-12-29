import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";

const {
  CANVAS_BROWSER_URL: url,
  BROWSER_TEST_PLAYWRIGHT_MODULE: playwright,
  BROWSER_TEST_EXECUTABLE: executablePath,
} = process.env;
const stamp = "2026-01-01T00:00:00Z";

function fixture(path, more, modelsEnabled) {
  const workspace = {
    id: "22222222-2222-4222-8222-222222222222",
    type: "personal",
    name: "测试空间",
    role: "owner",
    status: "active",
    planKey: "free",
  };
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
  const preferences = {
    userEnabled: modelsEnabled,
    platformEnabled: true,
    effectiveEnabled: modelsEnabled,
  };
  switch (path) {
    case "/auth/session":
      return {
        workspace,
        user: {
          id: "11111111-1111-4111-8111-111111111111",
          userNumber: 10001,
          username: "artist",
          email: "artist@example.test",
          status: "active",
          emailVerified: true,
        },
      };
    case "/workspaces/current":
      return { workspace };
    case "/workspaces/current/usage":
      return {
        projects: [80, 210, 0].map((storageBytes, index) => ({
          ...project,
          storageBytes,
          fileCount: index + 1,
          name: ["海报练习", "短片分镜", "空项目"][index],
          projectId: String(index),
        })),
        storage: {
          quotaBytes: 1000,
          usedBytes: 290,
          reservedBytes: 10,
          totalBytes: 300,
          availableBytes: 700,
        },
      };
    case "/projects":
      return { projects: [project], nextCursor: null };
    case "/projects/" + project.id:
      return { project };
    case "/projects/" + project.id + "/graph":
      return {
        projectId: project.id,
        version: 0,
        sequence: 0,
        nodes: [],
        edges: [],
      };
    case "/settings":
      return { settings: { autosaveIntervalMs: 60000 } };
    case "/auth/devices":
      return { devices: [] };
    case "/community/me/posts":
      return {
        items: [
          {
            id: "post",
            assetId: project.id,
            title: "测试投稿",
            tags: ["插画"],
            status: "rejected",
            moderationReason: "请修改标题",
            createdAt: stamp,
          },
        ],
        nextCursor: null,
      };
    case "/assets/" + project.id + "/url":
      return {
        assetId: project.id,
        url: "https://assets.example.test/preview.svg",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      };
    case "/community/profile":
      return { profile: { publicNickname: "林间" } };
    case "/official-models":
      return { preferences, models: [] };
    case "/official-models/health":
      if (!modelsEnabled) return { asOf: stamp, models: [] };
      return {
        asOf: stamp,
        models: [
          {
            id: "image",
            name: "Seedream 5 Pro",
            successRate: 96.2,
            hours: [
              ...Array(4).fill(null),
              ...Array(15).fill(100),
              50,
              0,
              null,
              100,
              100,
            ],
          },
          {
            id: "image2",
            name: "G-Image 2.5",
            successRate: null,
            hours: Array(24).fill(null),
          },
          {
            id: "long",
            name: "Studio Image Ultra High Resolution",
            successRate: 78.43,
            hours: [...Array(18).fill(100), null, 0, 100, 93, 100, 62],
          },
          {
            id: "failed",
            name: "G-Image 2",
            successRate: 0,
            hours: [...Array(21).fill(null), 0, 0, 0],
          },
        ],
      };
    case "/official-generation/preferences":
      return preferences;
    case "/credits":
      return { available: 100_100, reserved: 0, updatedAt: stamp };
    case "/credits/entries":
      return {
        items: (more ? ["b", "c"] : ["a", "b"]).map((id) => ({
          id,
          type: "redemption",
          availableDelta: 10,
          reservedDelta: 0,
          createdAt: stamp,
        })),
        nextCursor: more ? null : "next",
      };
    case "/task-records":
      return {
        items: [
          {
            id: more ? "b" : "a",
            clientTaskId: more ? "test-b" : "test-a",
            failureCategory: more ? "network" : null,
            title: more ? "镜头运动" : "场景描述",
            status: more ? "failed" : "succeeded",
            category: more ? "video" : "text",
            durationMs: 1000,
            completedAt: stamp,
            resultCount: 1,
          },
        ],
        nextCursor: more ? null : "next",
      };
    default:
      return { items: [], nextCursor: null };
  }
}

const browserOptions = {
  skip:
    url && playwright && executablePath
      ? false
      : "Requires a local canvas dev server and Playwright browser",
  timeout: 60000,
};

test(
  "toolbar notifications stay readable after marking an expanded item read",
  browserOptions,
  async () => {
    const { chromium } = await import(pathToFileURL(playwright).href);
    const browser = await chromium.launch({ headless: true, executablePath });
    try {
      const page = await browser.newPage({
        viewport: { width: 320, height: 568 },
      });
      const notice = {
        id: "update",
        category: "product_update",
        title: "图片编辑更新",
        content: "在图片节点中打开编辑器即可使用局部重绘。",
        publishedAt: stamp,
        readAt: null,
      };
      const receipts = [];
      await page.route("**/api/v1/**", (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.slice("/api/v1".length);
        if (path === "/announcements")
          return route.fulfill({
            json: { items: [notice], unreadCount: notice.readAt ? 0 : 1 },
          });
        if (path === "/announcements/read") {
          receipts.push(request.postDataJSON().announcementIds);
          notice.readAt = stamp;
          return route.fulfill({ json: { readAt: stamp, updatedCount: 1 } });
        }
        return route.fulfill({ json: fixture(path, false, false) });
      });
      await page.goto(new URL("/canvas", url).href);
      const trigger = page.getByTestId("notification-center-button");
      const panel = page.getByTestId("notification-center-panel");
      await trigger.click();
      await panel.getByRole("tab", { name: /未读/ }).click();
      const row = panel.getByRole("button", { name: new RegExp(notice.title) });
      await row.waitFor();
      assert.equal(await panel.getByText(notice.content).count(), 0);
      await row.click();
      await page.getByRole("button", { name: "通知", exact: true }).waitFor();
      await panel.getByText(notice.content).waitFor();
      assert.equal(await row.getAttribute("aria-expanded"), "true");
      assert.ok(
        await panel.evaluate((el) => el.scrollWidth === el.clientWidth),
      );
      await row.click();
      await panel.getByText("没有未读通知").waitFor();
      assert.ok(
        await panel.evaluate((el) => el.contains(document.activeElement)),
      );
      assert.deepEqual(receipts, [[notice.id]]);
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "hidden" });
      assert.ok(await trigger.evaluate((el) => el === document.activeElement));
    } finally {
      await browser.close();
    }
  },
);

test(
  "settings navigation, local connection test and paginated history work at desktop and mobile sizes",
  browserOptions,
  async () => {
    const { chromium } = await import(pathToFileURL(playwright).href);
    const browser = await chromium.launch({ headless: true, executablePath });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(8000);
      const errors = [];
      const probes = [];
      let modelsEnabled = true;
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/api/v1/**", (route) => {
        const request = route.request();
        const endpoint = new URL(request.url());
        const path = endpoint.pathname.slice("/api/v1".length);
        if (
          path === "/official-generation/preferences" &&
          request.method() === "PATCH"
        )
          modelsEnabled = request.postDataJSON().enabled;
        if (request.postData()?.includes("fixture-only"))
          errors.push("A provider credential was sent to Cloud");
        return route.fulfill({
          json: fixture(
            path,
            endpoint.searchParams.has("cursor"),
            modelsEnabled,
          ),
        });
      });
      await page.route("https://assets.example.test/**", (route) =>
        route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="100" height="80" fill="#c4b5fd"/></svg>',
        }),
      );
      await page.route("https://relay.example.test/**", (route) => {
        const request = route.request();
        probes.push([request.method(), new URL(request.url()).pathname]);
        return route.fulfill({
          status: probes.length === 2 ? 401 : 200,
          headers: { "access-control-allow-origin": "*" },
          json: { data: [{ id: "fixture-image" }, { id: "fixture-other" }] },
        });
      });
      await page.goto(new URL("/canvas", url).href);
      await page.locator(".react-flow").waitFor();
      const button = (name) => page.getByRole("button", { name, exact: true });
      const accountButton = button("用户菜单");
      const accountMenu = page.getByRole("menu", { name: "用户菜单" });
      const menuItem = (name) =>
        accountMenu.getByRole("menuitem", { name, exact: true });
      const open = async () => {
        await accountButton.click();
        await menuItem("设置").click();
      };
      const show = (id) => page.getByTestId("settings-category-" + id).click();
      const dialog = page.locator(".settings-center");
      const detail = page.locator(".sc-detail");

      const key = (code) => page.keyboard.press(code);
      const focused = (locator) =>
        locator.evaluate((el) => document.activeElement === el);
      await accountButton.focus();
      await key("ArrowDown");
      await accountMenu.waitFor();
      assert.ok(await focused(menuItem("个人资料")));
      await key("ArrowDown");
      assert.ok(await focused(menuItem("模型管理")));
      await key("ArrowRight");
      assert.ok(await focused(menuItem("任务记录")));
      await key("End");
      assert.ok(await focused(menuItem("退出登录")));
      await key("Escape");
      await accountMenu.waitFor({ state: "hidden" });
      assert.ok(await focused(accountButton));
      await key("ArrowUp");
      await accountMenu.waitFor();
      assert.ok(await focused(menuItem("退出登录")));
      await key("Home");
      await key("Enter");
      await detail
        .getByRole("heading", { name: "个人资料", exact: true })
        .waitFor();
      await key("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.ok(await focused(accountButton));
      await accountButton.click();
      await page.mouse.click(2, 200);
      await accountMenu.waitFor({ state: "hidden" });
      await page.setViewportSize({ width: 375, height: 812 });
      for (const name of ["模型管理", "任务记录", "存储管理", "设备管理"]) {
        await accountButton.click();
        await menuItem(name).click();
        await accountMenu.waitFor({ state: "hidden" });
        await detail.getByRole("heading", { name, exact: true }).waitFor();
        await key("Escape");
        await dialog.waitFor({ state: "hidden" });
      }
      await page.setViewportSize({ width: 320, height: 240 });
      await accountButton.click();
      await accountMenu.waitFor();
      assert.ok(
        await accountMenu.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return (
            rect.left >= 0 &&
            rect.right <= innerWidth &&
            rect.bottom <= innerHeight &&
            el.scrollWidth <= el.clientWidth + 1
          );
        }),
      );
      await key("End");
      assert.ok(
        await menuItem("退出登录").evaluate(
          (el) => el.getBoundingClientRect().bottom <= innerHeight,
        ),
      );
      await key("Escape");
      const modal = page.locator(".sc-modal");
      const closeModal = async () => {
        await modal.waitFor();
        assert.ok(
          await modal.evaluate((el) =>
            [
              el,
              ...el.querySelectorAll(".sc-modal-content,.sc-modal-toolbar"),
            ].every((node) => node.scrollWidth <= node.clientWidth + 1),
          ),
        );
        await page.keyboard.press("Escape");
        await modal.waitFor({ state: "hidden" });
        assert.ok(await detail.isVisible());
      };
      for (const width of [1440, 1280, 1024, 768, 375]) {
        await page.setViewportSize({ width, height: 812 });
        await open();
        await dialog.waitFor();
        assert.equal(
          await dialog.evaluate((el) => getComputedStyle(el).display),
          width < 768 ? "flex" : "grid",
        );
        for (const id of [
          "account",
          "devices",
          "models",
          "credits",
          "modelHealth",
          "canvas",
          "appearance",
          "storage",
          "tasks",
          "community",
        ]) {
          await show(id);
          await detail.waitFor();
          if (id === "credits") {
            await detail.getByText("积分明细", { exact: true }).waitFor();
            assert.equal(await detail.getByRole("slider").count(), 0);
          }
          if (id === "modelHealth") {
            await detail
              .getByRole("heading", { name: "官方模型状态", exact: true })
              .waitFor();
            assert.equal(await detail.getByLabel("兑换码").count(), 0);
            const bar = detail.getByRole("slider", {
              name: "Seedream 5 Pro 每小时成功率",
            });
            await bar.waitFor();
            assert.equal(await bar.locator("span").count(), 24);
            await detail.getByText("96.2%", { exact: true }).waitFor();
            await bar.focus();
            await key("Home");
            assert.match(await bar.getAttribute("aria-valuetext"), /暂无数据/);
            await key("End");
            assert.match(
              await bar.getAttribute("aria-valuetext"),
              /成功率 100%/,
            );
          }
          assert.ok(
            await detail.evaluate((el) =>
              [
                el,
                ...el.querySelectorAll(
                  ".sc-body,.sc-provider-detail,.sc-models",
                ),
              ].every((n) => n.scrollWidth <= n.clientWidth + 1),
            ),
            width + " " + id,
          );
          if (width < 768) await button("返回设置目录").click();
        }
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      }
      const credits = page.getByRole("button", {
        name: "平台模型与积分，可用 100100 积分",
      });
      assert.equal(await credits.textContent(), "100K");
      const creditBox = await credits.boundingBox();
      await page.mouse.move(
        creditBox.x + creditBox.width / 2,
        creditBox.y + creditBox.height / 2,
      );
      await page
        .getByText("平台模型与积分，可用 100100 积分", { exact: true })
        .waitFor();
      await credits.click();
      await detail.getByText("100100", { exact: true }).waitFor();
      await button("加载更多").click();
      // The button changes its label while the next page is still in flight.
      await detail.locator("time").nth(2).waitFor();
      await button("加载更多").waitFor({ state: "hidden" });
      assert.equal(await detail.locator("time").count(), 3);
      const modelSwitch = detail.getByRole("switch", { name: "启用平台模型" });
      await modelSwitch.click();
      await detail.getByText("平台模型已关闭", { exact: true }).waitFor();
      await button("返回设置目录").click();
      await show("modelHealth");
      await button("前往平台模型与积分").click();
      await modelSwitch.click();
      await button("确认开启").click();
      await detail.getByText("平台模型已开启", { exact: true }).waitFor();
      await button("返回设置目录").click();
      await show("modelHealth");
      await detail
        .getByRole("slider", { name: "Seedream 5 Pro 每小时成功率" })
        .waitFor();
      await button("返回设置目录").click();
      await show("account");
      await button("修改密码").click();
      await page.locator("#account-password-current:focus").waitFor();
      await closeModal();
      await button("修改密码").evaluate((el) => {
        if (document.activeElement !== el)
          throw new Error("Focus did not return to the trigger");
      });
      await button("返回设置目录").click();
      await show("community");
      await button("预览 测试投稿").click();
      await modal.locator("img").waitFor();
      await closeModal();
      await button("编辑投稿").click();
      await modal.getByText("修改后将重新提交审核。").waitFor();
      await closeModal();
      await button("返回设置目录").click();
      await show("storage");
      const ranked = page.locator(".sc-storage-item");
      await ranked.first().getByText("短片分镜").waitFor();
      await page.getByLabel("搜索项目", { exact: true }).fill("海报");
      assert.equal(await ranked.count(), 1);
      assert.equal(await ranked.first().getAttribute("value"), "2");
      await button("返回设置目录").click();
      await show("tasks");
      await page.getByLabel("任务类型").selectOption("video");
      await page.getByLabel("任务状态").selectOption("failed");
      await page.getByText("已加载的记录中没有匹配的任务").waitFor();
      await button("加载更多").click();
      await page.getByText("镜头运动", { exact: true }).click();
      await modal.getByText("网络连接失败").waitFor();
      await closeModal();
      await page.getByLabel("搜索任务标题", { exact: true }).fill("场景");
      await page.getByText("已加载的记录中没有匹配的任务").waitFor();
      await button("重置").click();
      await page.getByText("场景描述", { exact: true }).waitFor();
      await button("返回设置目录").click();
      await show("models");
      for (const [index, name] of ["服务商一", "服务商二"].entries()) {
        await button("添加服务商").click();
        await page.getByPlaceholder("例如 OpenAI").fill(name);
        await button("确定").click();
        await page
          .locator("input[name=provider-base-url]")
          .fill("https://relay.example.test/v1");
        await page.locator("input[name=provider-api-key]").fill("fixture-only");
        await button("测试连接").click();
        await page
          .getByText(index === 0 ? "连接成功" : "鉴权失败", { exact: false })
          .first()
          .waitFor();
        assert.equal(
          await page.getByText("fixture-image", { exact: true }).count(),
          0,
        );
      }
      assert.deepEqual(probes, [
        ["GET", "/v1/models"],
        ["GET", "/v1/models"],
      ]);
      await button("添加服务商").click();
      await page.getByPlaceholder("例如 OpenAI").waitFor();
      await page.keyboard.press("Escape");
      await page.getByPlaceholder("例如 OpenAI").waitFor({ state: "hidden" });
      assert.ok(await detail.isVisible());
      await button("获取模型列表").click();
      await modal.getByLabel("fixture-other 分类").selectOption("video");
      await modal.getByLabel("选择 fixture-other").check();
      await modal.getByLabel("搜索模型 ID", { exact: true }).fill("image");
      await modal.getByLabel("全选可见项").check();
      await button("添加所选 (2)").click();
      await modal.getByText("已添加 2 个模型").waitFor();
      await closeModal();
      await button("视频 1").click();
      await button("设置模型 fixture-other").waitFor();
      await button("图片 1").click();
      await button("手工添加模型").click();
      await modal.getByLabel("模型 ID", { exact: true }).fill("fixture-manual");
      await modal
        .getByLabel("生图接口")
        .selectOption("gemini-generate-content");
      await button("添加模型").click();
      await button("设置模型 fixture-manual").click();
      assert.equal(
        await modal.getByLabel("生图接口").inputValue(),
        "gemini-generate-content",
      );
      await modal.getByLabel("显示名称").fill("图片测试");
      await button("完成").click();
      await button("设置模型 图片测试").waitFor();
      await page
        .getByLabel("搜索名称或模型 ID", { exact: true })
        .fill("MANUAL");
      assert.equal(await detail.locator(".sc-model").count(), 1);
      await button("移除模型 图片测试").click();
      await closeModal();
      await button("设置模型 图片测试").waitFor();
      assert.deepEqual(probes.slice(2), [["GET", "/v1/models"]]);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
