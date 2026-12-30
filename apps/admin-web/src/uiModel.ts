import type {
  AdminManagedUserStatus,
  AdminRole,
  SystemUpdateRecord,
  SystemUpdateStatusResponse,
} from "@ai-canvas-cloud/contracts";

export const ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: "超级管理员",
  operator: "运营管理员",
  support: "支持人员",
  auditor: "审计员",
};

export const USER_STATUS_LABELS: Record<AdminManagedUserStatus, string> = {
  active: "正常",
  disabled: "已封禁",
  deleted: "已删除",
};

export function updateSummary(
  status: SystemUpdateStatusResponse,
  history: SystemUpdateRecord[],
): { type: "info" | "success" | "error"; message: string } {
  if (!status.enabled)
    return { type: "info", message: "当前环境未启用在线更新" };
  if (status.state === "queued") return { type: "info", message: "等待执行" };
  if (status.state === "running") return { type: "info", message: "正在更新" };
  if (!status.currentDigest || !status.latestDigest)
    return { type: "info", message: "暂无可比较的镜像" };
  if (status.currentDigest === status.latestDigest)
    return { type: "success", message: "已是最新版本" };
  const retry =
    status.state === "failed" &&
    history.some(
      (item) =>
        item.requestId === status.requestId &&
        item.action === "update" &&
        item.state === "failed" &&
        item.digest === status.latestDigest,
    );
  return retry
    ? { type: "error", message: "上次更新未完成" }
    : { type: "info", message: "发现可用更新" };
}

export function formatDateTime(value: string | null) {
  return value
    ? new Date(value).toLocaleString("zh-CN", { hour12: false })
    : "-";
}

export function formatNumber(value: number) {
  return new Intl.NumberFormat("zh-CN").format(value);
}

export function formatPercent(value: number, maximumFractionDigits = 1) {
  const normalized = Number.isFinite(value) ? Math.max(0, value) : 0;
  const fractionDigits =
    normalized > 0 && normalized < 0.1
      ? Math.max(2, maximumFractionDigits)
      : maximumFractionDigits;
  const formatted = normalized.toFixed(fractionDigits);
  return `${fractionDigits > 0 ? formatted.replace(/\.?0+$/, "") : formatted}%`;
}

export function formatBytes(value: number) {
  if (value < 1024) return `${formatNumber(value)} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let amount = value / 1024;
  let unit = units[0]!;
  for (let index = 1; index < units.length && amount >= 1024; index += 1) {
    amount /= 1024;
    unit = units[index]!;
  }
  return `${amount >= 10 ? amount.toFixed(1) : amount.toFixed(2)} ${unit}`;
}
