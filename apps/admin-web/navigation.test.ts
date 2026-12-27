import assert from "node:assert/strict";
import test from "node:test";
import {
  adminPath,
  groupsForRole,
  navigationForRole,
  officialTabRedirect,
  pageForPath,
} from "./src/navigation";
import { matchesModel } from "./src/officialModelFilters";
import {
  formatBytes,
  formatDateTime,
  formatPercent,
  ROLE_LABELS,
  USER_STATUS_LABELS,
} from "./src/uiModel";

test("admin navigation follows the existing RBAC projection", () => {
  assert.deepEqual(
    navigationForRole("super_admin").map((item) => item.key),
    [
      "dashboard",
      "users",
      "community",
      "announcements",
      "official-generation",
      "providers",
      "image-tasks",
      "credits",
      "codes",
      "site",
      "storage",
      "smtp",
      "updates",
      "security",
      "audit",
    ],
  );
  assert.deepEqual(
    navigationForRole("operator").map((item) => item.key),
    ["dashboard", "community", "announcements", "site", "security", "audit"],
  );
  assert.deepEqual(
    navigationForRole("support").map((item) => item.key),
    ["dashboard", "users", "security", "audit"],
  );
  assert.deepEqual(
    navigationForRole("auditor").map((item) => item.key),
    ["dashboard", "security", "audit"],
  );
});

test("admin groups show each authorized page once and omit empty sections", () => {
  assert.deepEqual(
    groupsForRole("super_admin").map(({ key, children }) => [
      key,
      children.map((page) => page.key),
    ]),
    [
      ["operations", ["users", "community", "announcements"]],
      ["models", ["official-generation", "providers", "image-tasks"]],
      ["credits", ["credits", "codes"]],
      ["settings", ["site", "storage", "smtp", "updates"]],
      ["security", ["security", "audit"]],
    ],
  );
  for (const role of [
    "super_admin",
    "operator",
    "support",
    "auditor",
  ] as const) {
    const groups = groupsForRole(role);
    assert.ok(groups.every(({ children }) => children.length > 0));
    assert.deepEqual(
      groups.flatMap(({ children }) => children),
      navigationForRole(role).filter(({ key }) => key !== "dashboard"),
    );
  }
});

test("deep links select the matching menu entry and preserve old model bookmarks", () => {
  for (const page of navigationForRole("super_admin")) {
    assert.equal(pageForPath(page.path)?.key, page.key);
  }
  assert.equal(pageForPath("/users/123")?.key, "users");
  assert.equal(pageForPath("/SETTINGS/SITE/")?.key, "site");
  assert.equal(pageForPath("/unknown"), undefined);
  assert.equal(officialTabRedirect("providers"), "/models/providers");
  assert.equal(officialTabRedirect("credits"), "/credits/rules");
  assert.equal(officialTabRedirect("codes"), "/credits/codes");
  for (const tab of [null, "models", "unknown", "//external"]) {
    assert.equal(officialTabRedirect(tab), null);
  }
});

test("admin labels cover every role and managed user status", () => {
  assert.deepEqual(Object.keys(ROLE_LABELS).sort(), [
    "auditor",
    "operator",
    "super_admin",
    "support",
  ]);
  assert.deepEqual(USER_STATUS_LABELS, {
    active: "正常",
    disabled: "已封禁",
    deleted: "已删除",
  });
});

test("admin formatters keep compact operational values readable", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1024), "1.00 KiB");
  assert.equal(formatBytes(10 * 1024), "10.0 KiB");
  assert.equal(formatPercent(25, 0), "25%");
  assert.equal(formatPercent(20, 0), "20%");
  assert.equal(formatPercent(0.0089), "0.01%");
  assert.equal(formatDateTime(null), "-");
});

test("admin routes are unique, with nested settings limited to the current role", () => {
  const paths = navigationForRole("super_admin").map(({ key }) =>
    adminPath(key),
  );
  assert.equal(new Set(paths).size, paths.length);
  assert.ok(paths.includes("/users"));
  assert.ok(paths.includes("/official-generation"));
  assert.deepEqual(
    navigationForRole("operator")
      .map(({ key }) => adminPath(key))
      .filter((path) => path.startsWith("/settings/")),
    ["/settings/site"],
  );
});

test("model filters distinguish disabled and archived entries and combine with keyword and provider", () => {
  const model = {
    name: "风景",
    upstreamModelId: "Landscape-1",
    providerRevisionId: "A",
    status: "disabled",
    archivedAt: null,
  } as const;
  const archived = { ...model, archivedAt: "2026-12-23T00:00:00Z" };
  assert.ok(matchesModel(model, { keyword: " 风景 ", status: "disabled" }));
  assert.ok(
    matchesModel(model, { keyword: "LANdscape", providerRevisionId: "A" }),
  );
  assert.ok(
    !matchesModel(model, { keyword: "Landscape", providerRevisionId: "B" }),
  );
  assert.ok(!matchesModel(model, { status: "active" }));
  assert.ok(!matchesModel(model, { status: "archived" }));
  assert.ok(!matchesModel(archived, {}));
  assert.ok(matchesModel(archived, { status: "any", providerRevisionId: "A" }));
  assert.ok(
    !matchesModel(archived, { status: "any", providerRevisionId: "B" }),
  );
  assert.ok(!matchesModel(archived, { status: "disabled" }));
  assert.ok(matchesModel(archived, { status: "archived" }));
});

test("secondary channels remain discoverable for provider cleanup and keyword search", () => {
  const model = {
    name: "Images",
    providerRevisionId: "first",
    upstreamModelId: "x",
    status: "active" as const,
    archivedAt: null,
    fallbackChannels: [
      {
        providerRevisionId: "second",
        upstreamModelId: "spare",
        enabled: false,
        imageApiProtocol: "auto" as const,
        parameterTemplate: "auto" as const,
      },
    ],
  };
  assert.equal(
    matchesModel(model, { providerRevisionId: "second", keyword: "SPARE" }),
    true,
  );
  assert.equal(matchesModel(model, { providerRevisionId: "other" }), false);
});
