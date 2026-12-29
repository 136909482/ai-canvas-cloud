import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";

const {
  ADMIN_BROWSER_URL: url,
  BROWSER_TEST_PLAYWRIGHT_MODULE: playwright,
  BROWSER_TEST_EXECUTABLE: executablePath,
} = process.env;

test(
  "admin login keeps console routes deferred and opens the audit table after captcha login",
  {
    skip:
      url && playwright && executablePath
        ? false
        : "Requires a local admin site and Playwright browser",
    timeout: 60_000,
  },
  async () => {
    const { chromium } = await import(pathToFileURL(playwright).href);
    const browser = await chromium.launch({ headless: true, executablePath });
    try {
      const page = await browser.newPage({
        viewport: { width: 1200, height: 800 },
      });
      page.setDefaultTimeout(8_000);
      const consoleScripts = [];
      const pageErrors = [];
      const logins = [];
      let captchaVersion = 0;
      let authenticated = false;
      const expiresAt = "2099-01-01T00:00:00Z";
      const session = {
        admin: {
          id: "test",
          username: "test-admin",
          role: "super_admin",
          status: "active",
        },
        expiresAt,
      };
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (
          /\/(?:AdminConsole|AuditView|DashboardView|Table|pro-table-vendor)(?:[.-]|$)/.test(
            path,
          )
        ) {
          consoleScripts.push(path);
        }
      });
      await page.route("**/admin/v1/**", (route) => {
        const request = route.request();
        const { pathname, searchParams } = new URL(request.url());
        const respond = (json, status = 200) => route.fulfill({ status, json });
        switch (pathname) {
          case "/admin/v1/auth/session":
            return authenticated ? respond(session) : respond({}, 401);
          case "/admin/v1/auth/csrf":
            return respond({ token: "test-only" });
          case "/admin/v1/auth/captcha":
            return respond({
              enabled: true,
              challenge: {
                id: String(++captchaVersion),
                expiresAt,
                imageDataUrl:
                  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
              },
            });
          case "/admin/v1/auth/login":
            logins.push(request.postDataJSON());
            if (logins.length === 1) {
              return respond({ error: { message: "验证码错误" } }, 400);
            }
            authenticated = true;
            return respond({ state: "authenticated", session });
          case "/admin/v1/auth/logout":
            authenticated = false;
            return respond({ success: true });
          case "/admin/v1/system-update/history":
            return respond({ items: [] });
          case "/admin/v1/system-update": {
            const current = {
              version: "0.3.0",
              commit: "abc123",
              publishedAt: "2026-09-01T00:00:00Z",
              migration: "0058",
              modules: {
                web: "version1",
                "admin-web": "admin",
                database: "db",
                backend: "backend",
              },
            };
            return respond({
              current,
              candidate: {
                ...current,
                modules: { ...current.modules, web: "version2" },
              },
              state: "idle",
              enabled: true,
              updateAvailable: true,
              rollbackAvailable: true,
              checkedAt: current.publishedAt,
            });
          }
          case "/admin/v1/audit-events":
            return respond({
              items: searchParams.has("action")
                ? []
                : [
                    {
                      id: "test-audit",
                      adminUserId: "test",
                      adminRole: "super_admin",
                      action: "project.test",
                      targetType: "project",
                      targetId: "test-project",
                      result: "success",
                      requestId: "test-request",
                      before: {},
                      after: {},
                      createdAt: "2026-09-01T00:00:00Z",
                    },
                  ],
              nextCursor: null,
            });
          default:
            return respond({}, 404);
        }
      });

      await page.goto(url + "/#/audit");
      await page.getByRole("heading", { name: "管理员登录" }).waitFor();
      const username = page.getByLabel("管理员账号");
      const password = page.getByLabel("密码", { exact: true });
      const captcha = page.getByLabel("验证码", { exact: true });
      await username.fill("test-admin");
      await password.fill("test-password");
      await captcha.fill("00000");
      const loginButton = page.locator(
        ".login-panel button[type=submit]:enabled",
      );
      await loginButton.click();
      await page.getByText("验证码错误", { exact: true }).waitFor();
      assert.deepEqual(consoleScripts, []);

      await loginButton.waitFor();
      await password.fill("test-password");
      await captcha.fill("12345");
      await captcha.press("Enter");
      await page.getByRole("row").filter({ hasText: "project.test" }).waitFor();
      assert.equal(logins.length, 2);
      assert.equal(logins[1].captchaCode, "12345");
      assert.notEqual(
        logins[1].captchaChallengeId,
        logins[0].captchaChallengeId,
      );

      await page.getByPlaceholder("输入完整动作名").fill("project.missing");
      const filtered = page.waitForRequest((request) => {
        const { pathname, searchParams } = new URL(request.url());
        return (
          pathname === "/admin/v1/audit-events" &&
          searchParams.get("action") === "project.missing"
        );
      });
      await page.getByRole("button", { name: /^查\s*询$/ }).click();
      await filtered;
      await page.getByText("没有符合条件的审计事件").waitFor();
      await page.goto(url + "/#/updates");
      await page.getByText("普通网站", { exact: true }).waitFor();
      await page.getByRole("button", { name: "一键更新" }).click();
      await page
        .getByRole("dialog")
        .getByText(/仅切换前端资源/)
        .waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "回退前端" }).click();
      await page
        .getByRole("dialog")
        .getByText(/上一个兼容版本/)
        .waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "管理员菜单" }).click();
      await page.getByRole("menuitem", { name: "退出登录" }).click();
      await page.getByRole("heading", { name: "管理员登录" }).waitFor();
      assert.deepEqual(pageErrors, []);
    } finally {
      await browser.close();
    }
  },
);
