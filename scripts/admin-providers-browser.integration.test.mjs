import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";

const {
  ADMIN_BROWSER_URL: url,
  BROWSER_TEST_PLAYWRIGHT_MODULE: playwright,
  BROWSER_TEST_EXECUTABLE: executablePath,
} = process.env;

test(
  "admin providers can be edited, paused, resumed and removed only after confirmation",
  {
    skip:
      url && playwright && executablePath
        ? false
        : "Requires a local admin dev server and Playwright browser",
    timeout: 60000,
  },
  async () => {
    const { chromium } = await import(pathToFileURL(playwright).href);
    const browser = await chromium.launch({ headless: true, executablePath });
    try {
      const page = await browser.newPage({
        viewport: { width: 1044, height: 720 },
      });
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const template = {
        protocol: "openai-compatible",
        status: "active",
        credentialsConfigured: true,
        chatModelCount: 0,
        linkedChatModels: [],
        createdAt: "2026-09-01T01:02:03Z",
      };
      let items = [
        {
          ...template,
          id: "relay",
          displayName: "中转站 A",
          baseUrl: "https://relay.example.test/v1",
          imageModelCount: 1,
          chatModelCount: 1,
          linkedChatModels: [{ id: "legacy", name: "旧对话模型" }],
        },
        {
          ...template,
          id: "spare",
          displayName: "备用渠道",
          baseUrl: "https://spare.example.test",
          imageModelCount: 0,
        },
      ];
      const writes = [];
      await page.route("**/admin/v1/**", (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.slice("/admin/v1/".length);
        const respond = (json) => route.fulfill({ json });
        if (path === "auth/session")
          return respond({
            admin: {
              id: "test",
              role: "super_admin",
              username: "admin",
              status: "active",
            },
            expiresAt: "2099-01-01T00:00:00Z",
          });
        if (path === "auth/csrf") return respond({ token: "test-only" });
        if (path === "official-providers") return respond({ items });
        if (path === "official-models")
          return respond({
            items: items
              .map((p, i) => ({
                id: "model-" + p.id,
                name: i ? "无关模型" : "关联图片模型",
                status: "active",
                providerRevisionId: p.id,
                providerName: p.displayName,
                upstreamModelId: "image",
                updatedAt: template.createdAt,
                imageApiProtocol: "openai-images",
                prices: { "1K": 1 },
                archivedAt: i ? null : template.createdAt,
              }))
              .filter(
                (model) =>
                  model.id !== "model-relay" || items[0].imageModelCount > 0,
              ),
          });
        if (request.method() !== "POST") return respond({});
        const [, id, action] = path.split("/");
        const provider = items.find((p) => p.id === id);
        const body = request.postDataJSON();
        writes.push([id, action]);
        if (path.startsWith("official-models/") && action === "delete") {
          if (
            body.kind === "image" &&
            body.expectedUpdatedAt !== template.createdAt
          )
            errors.push("missing model version");
          const target = items.find((p) => p.id === body.providerRevisionId);
          if (target.id !== "relay") errors.push("unexpected binding");
          if (body.kind === "image") target.imageModelCount = 0;
          else {
            target.linkedChatModels = [];
            target.chatModelCount = 0;
          }
          return respond({ ok: true });
        }
        if (action === "delete") items = items.filter((p) => p !== provider);
        else if (action === "enable" || action === "disable")
          provider.status = action === "enable" ? "active" : "disabled";
        else if (!action) {
          if ("apiKey" in body) errors.push("An empty credential was sent");
          provider.displayName = body.displayName;
        }
        return respond(provider);
      });
      await page.goto(url + "/#/models/providers");
      const row = (name) => page.getByRole("row").filter({ hasText: name });
      const dialog = page.getByRole("dialog");
      const button = (locator, name) => locator.getByRole("button", { name });
      const menuItem = (name) =>
        page.getByRole("menuitem", { name, exact: true });
      const more = async (name, action) => {
        await button(row(name), /更多/).click();
        await menuItem(action).click();
        await dialog.waitFor();
        await menuItem("删除").waitFor({ state: "hidden" });
      };
      await row("中转站 A").waitFor();
      await button(row("备用渠道"), /编\s*辑/).click();
      assert.equal(
        await dialog.locator('input[type="password"]').inputValue(),
        "",
      );
      await dialog.getByLabel("显示名称").fill("新名称");
      await dialog
        .getByLabel("HTTPS 服务地址")
        .fill("https://other.example.test");
      await button(dialog, "保存修改").click();
      await dialog.getByText(/请填写 API Key/).waitFor();
      assert.equal(writes.length, 0);
      await dialog
        .getByLabel("HTTPS 服务地址")
        .fill("https://spare.example.test");
      await button(dialog, "保存修改").click();
      await row("新名称").waitFor();
      for (const action of ["停用", "启用"]) {
        await more("新名称", action);
        await button(dialog, "确认" + action).click();
        await row("新名称").getByText(action, { exact: true }).waitFor();
      }
      await more("中转站 A", "删除");
      await dialog.getByText("请先解除模型关联").waitFor();
      await button(dialog, "查看关联模型").click();
      await row("关联图片模型").waitFor();
      assert.equal(await row("无关模型").count(), 0);
      await button(row("关联图片模型"), /删\s*除/).click();
      await dialog.getByText(/无法通过归档恢复/).waitFor();
      await button(dialog, /取\s*消/).click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(writes.length, 3);
      await button(row("关联图片模型"), /删\s*除/).click();
      await button(dialog, "确认删除").click();
      await row("关联图片模型").waitFor({ state: "hidden" });
      await page.getByText(/还关联 1 个模型/).waitFor();
      assert.equal(await button(page, "删除服务商").count(), 0);
      await button(row("旧对话模型"), /删\s*除/).click();
      await button(dialog, "确认删除").click();
      await page.getByText(/已无关联模型/).waitFor();
      assert.equal(writes.length, 5);
      await button(page, "删除服务商").click();
      await button(dialog, "确认删除").click();
      await row("新名称").waitFor();
      await page.setViewportSize({ width: 390, height: 800 });
      await more("新名称", "删除");
      await button(dialog, /取\s*消/).click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(writes.length, 6);
      await more("新名称", "删除");
      await button(dialog, "确认删除").click();
      await row("新名称").waitFor({ state: "hidden" });
      assert.deepEqual(writes, [
        ["spare", undefined],
        ["spare", "disable"],
        ["spare", "enable"],
        ["model-relay", "delete"],
        ["legacy", "delete"],
        ["relay", "delete"],
        ["spare", "delete"],
      ]);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
