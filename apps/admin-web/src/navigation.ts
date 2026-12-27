import type { AdminRole } from "@ai-canvas-cloud/contracts";

export const ADMIN_GROUPS = {
  operations: "日常运营",
  models: "模型管理",
  credits: "积分管理",
  settings: "系统设置",
  security: "安全与审计",
};

export type AdminGroup = keyof typeof ADMIN_GROUPS;

const ALL_ROLES: readonly AdminRole[] = [
  "super_admin",
  "operator",
  "support",
  "auditor",
];
const SUPER_ADMIN: readonly AdminRole[] = ["super_admin"];
const OPERATORS: readonly AdminRole[] = ["super_admin", "operator"];

interface AdminPage {
  label: string;
  path: string;
  group: AdminGroup | null;
  roles: readonly AdminRole[];
}

export const ADMIN_PAGES = {
  dashboard: {
    label: "运营概览",
    path: "/dashboard",
    group: null,
    roles: ALL_ROLES,
  },
  users: {
    label: "用户管理",
    path: "/users",
    group: "operations",
    roles: ["super_admin", "support"],
  },
  community: {
    label: "社区审核",
    path: "/community",
    group: "operations",
    roles: OPERATORS,
  },
  announcements: {
    label: "站内通知",
    path: "/announcements",
    group: "operations",
    roles: OPERATORS,
  },
  "official-generation": {
    label: "官方模型",
    path: "/official-generation",
    group: "models",
    roles: SUPER_ADMIN,
  },
  providers: {
    label: "服务商",
    path: "/models/providers",
    group: "models",
    roles: SUPER_ADMIN,
  },
  "image-tasks": {
    label: "任务日志",
    path: "/models/tasks",
    group: "models",
    roles: SUPER_ADMIN,
  },
  credits: {
    label: "积分规则",
    path: "/credits/rules",
    group: "credits",
    roles: SUPER_ADMIN,
  },
  codes: {
    label: "兑换码",
    path: "/credits/codes",
    group: "credits",
    roles: SUPER_ADMIN,
  },
  site: {
    label: "网站设置",
    path: "/settings/site",
    group: "settings",
    roles: OPERATORS,
  },
  storage: {
    label: "对象存储",
    path: "/settings/storage",
    group: "settings",
    roles: SUPER_ADMIN,
  },
  smtp: {
    label: "邮件服务",
    path: "/settings/smtp",
    group: "settings",
    roles: SUPER_ADMIN,
  },
  updates: {
    label: "系统更新",
    path: "/updates",
    group: "settings",
    roles: SUPER_ADMIN,
  },
  security: {
    label: "账号安全",
    path: "/security",
    group: "security",
    roles: ALL_ROLES,
  },
  audit: {
    label: "管理审计",
    path: "/audit",
    group: "security",
    roles: ALL_ROLES,
  },
} as const satisfies Record<string, AdminPage>;

export type AdminView = keyof typeof ADMIN_PAGES;
export type AdminNavigationItem = AdminPage & { key: AdminView };

const pages = (Object.keys(ADMIN_PAGES) as AdminView[]).map(
  (key): AdminNavigationItem => ({ key, ...ADMIN_PAGES[key] }),
);

export function navigationForRole(role: AdminRole) {
  return pages.filter((item) => item.roles.includes(role));
}

export function groupsForRole(role: AdminRole) {
  const visible = navigationForRole(role);
  return (Object.keys(ADMIN_GROUPS) as AdminGroup[])
    .map((key) => ({
      key,
      label: ADMIN_GROUPS[key],
      children: visible.filter((page) => page.group === key),
    }))
    .filter((group) => group.children.length > 0);
}

export function adminPath(view: AdminView) {
  return ADMIN_PAGES[view].path;
}

export function pageForPath(pathname: string) {
  const path = pathname.replace(/\/+$/, "").toLowerCase();
  return pages.find(
    (page) =>
      page.path === path ||
      (page.key === "users" && path.startsWith("/users/")),
  );
}

export function officialTabRedirect(tab: string | null) {
  return tab === "providers" || tab === "credits" || tab === "codes"
    ? adminPath(tab)
    : null;
}
