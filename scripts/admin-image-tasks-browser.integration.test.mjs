import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";

const {
  ADMIN_BROWSER_URL: url,
  BROWSER_TEST_PLAYWRIGHT_MODULE: playwright,
  BROWSER_TEST_EXECUTABLE: executablePath,
} = process.env;
test(
  "super admin can reorder relay channels, save one model and inspect a successful failover",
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
        viewport: { width: 1120, height: 820 },
      });
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const providers = ["中转站 A", "中转站 B"].map((displayName, index) => ({
        id: String(index + 1),
        displayName,
        status: "active",
        imageModelCount: 0,
        chatModelCount: 0,
        linkedChatModels: [],
      }));
      let saved;
      let modelRow;
      const updates = [];
      let filters;
      let pollFailed = false;
      const task = {
        id: "05fb011d-6d5b-4e38-b9c3-16c36625e65d",
        modelName: "GPT Image 2",
        resolution: "2K",
        operationType: "generate",
        price: 10,
        status: "succeeded",
        userNo: "10001",
        billingStatus: "captured",
        createdAt: "2026-12-24T07:45:01Z",
        startedAt: "2026-12-24T07:45:02Z",
        completedAt: "2026-12-24T07:45:26Z",
        attempts: [
          {
            priority: 1,
            status: "failed",
            providerName: "中转站 B",
            imageApiProtocol: "openai-images",
            httpStatus: 429,
            reason: "rate_limited",
            startedAt: "2026-12-24T07:45:02Z",
            completedAt: "2026-12-24T07:45:03Z",
          },
          {
            priority: 2,
            status: "succeeded",
            providerName: "中转站 A",
            imageApiProtocol: "openai-images",
            httpStatus: 200,
            reason: null,
            startedAt: "2026-12-24T07:45:03Z",
            completedAt: "2026-12-24T07:45:26Z",
          },
        ],
      };
      await page.route("**/admin/v1/**", (route) => {
        const request = route.request();
        const endpoint = new URL(request.url());
        const path = endpoint.pathname.slice("/admin/v1/".length);
        const send = (json) => route.fulfill({ json });
        if (path === "auth/session")
          return send({
            admin: {
              id: "test",
              role: "super_admin",
              username: "admin",
              status: "active",
            },
            expiresAt: "2099-01-01T00:00:00Z",
          });
        if (path === "auth/csrf") return send({ token: "test-only" });
        if (path === "official-providers") return send({ items: providers });
        if (path === "official-models" && request.method() === "POST") {
          saved = request.postDataJSON();
          modelRow = {
            ...saved,
            name: saved.publicName,
            id: "model",
            providerName: "中转站 B",
            imageApiProtocolSetting: saved.imageApiProtocol,
            imageApiProtocol: "openai-images",
            parameterTemplate: "gpt-image",
            updatedAt: "2026-12-24T08:00:00.000Z",
            prices: { ...saved.prices, "4K": null },
          };
          return send(modelRow);
        }
        if (path === "official-models/model" && request.method() === "POST") {
          const patch = request.postDataJSON();
          updates.push(patch);
          modelRow = {
            ...modelRow,
            ...patch,
            updatedAt: "2026-12-24T08:00:01.000Z",
          };
          return send(modelRow);
        }
        if (path === "official-models")
          return send({ items: modelRow ? [modelRow] : [] });
        if (path === "official-image-tasks") {
          filters = endpoint.searchParams;
          if (
            filters.get("detailId") === task.id &&
            filters.get("skipTotal") === "true" &&
            !pollFailed
          ) {
            pollFailed = true;
            return route.fulfill({ status: 503, json: {} });
          }
          if (filters.get("detailId") === task.id)
            return send({
              items: [],
              total: 0,
              detail: {
                ...task,
                attempts: task.attempts.map((a) => ({
                  ...a,
                  providerName: a.providerName + "（更新）",
                })),
              },
            });
          if (filters.has("withFailures"))
            return send({
              items: [
                task,
                {
                  ...task,
                  id: "new-job",
                  status: "running",
                  attempts: [task.attempts[0]],
                },
              ],
              total: 2,
            });
          return send({ items: [task], total: 1 });
        }
        return send({});
      });
      const dialog = page.getByRole("dialog");
      const button = (name) => page.getByRole("button", { name });
      await page.goto(url + "/#/official-generation");
      await button("新建模型").click();
      await dialog.getByLabel("公开名称").fill("GPT Image 2");
      const model = dialog.getByRole("combobox", { name: "上游模型 ID" });
      await model.fill("gpt-image-2");
      await button("添加渠道").click();
      await model.fill("gpt-image-2-all");
      await button("上移渠道 2").click();
      await dialog.getByRole("switch", { name: "启用渠道 2" }).click();
      await button("创建模型").click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(saved.providerRevisionId, "2");
      assert.equal(saved.upstreamModelId, "gpt-image-2-all");
      assert.equal(saved.fallbackChannels[0].providerRevisionId, "1");
      assert.equal(saved.fallbackChannels[0].upstreamModelId, "gpt-image-2");
      assert.equal(saved.fallbackChannels[0].enabled, false);
      const enabledSwitch = page.getByRole("switch", {
        name: "启用 GPT Image 2",
      });
      await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/official-models/model")),
        enabledSwitch.click(),
      ]);
      assert.deepEqual(updates[0], {
        status: "disabled",
        expectedUpdatedAt: "2026-12-24T08:00:00.000Z",
      });
      await button(/^编\s*辑$/).click();
      await button("保存修改").click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(updates[1].prices["4K"], null);
      assert.equal(updates[1].expectedUpdatedAt, "2026-12-24T08:00:01.000Z");
      await page.goto(url + "/#/models/tasks");
      await page.getByText(/切换成功/).waitFor();
      await Promise.all([
        page.waitForResponse((response) =>
          response.url().includes("withFailures=true"),
        ),
        page.getByLabel("含失败调用").check(),
      ]);
      assert.equal(filters.get("withFailures"), "true");
      await button(/明\s*细/)
        .first()
        .click();
      await dialog.getByText("渠道限流").waitFor();
      await dialog.getByText(/HTTP 200/).waitFor();
      await dialog.getByText(/HTTP 429/).waitFor();
      await page.getByText("任务日志加载失败，正在自动重试。").waitFor();
      await dialog.getByText(/中转站 A（更新）/).waitFor({ timeout: 16_000 });
      await page.setViewportSize({ width: 390, height: 800 });
      await dialog.getByText("渠道调用明细").waitFor();
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
