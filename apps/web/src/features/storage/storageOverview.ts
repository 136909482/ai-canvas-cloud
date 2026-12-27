export const WORKSPACE_STORAGE_USAGE_INVALIDATED_EVENT =
  "workspace-storage-usage-invalidated";

export function formatStorageBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }

  const units = ["B", "KB", "MB", "GB", "TB"] as const;
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  const formatted = new Intl.NumberFormat("zh-CN", {
    maximumFractionDigits: unitIndex === 0 ? 0 : value < 10 ? 2 : 1,
  }).format(value);

  return `${formatted} ${units[unitIndex]}`;
}

export function getStorageUsagePercentage(
  totalBytes: number,
  quotaBytes: number,
) {
  if (
    !Number.isFinite(totalBytes) ||
    !Number.isFinite(quotaBytes) ||
    totalBytes <= 0 ||
    quotaBytes <= 0
  ) {
    return 0;
  }

  return Math.min(100, Math.round((totalBytes / quotaBytes) * 1000) / 10);
}

export function rankStorageProjects<
  T extends { name: string; storageBytes: number },
>(projects: readonly T[], search: string) {
  const query = search.trim().toLowerCase();
  return [...projects]
    .sort((a, b) => b.storageBytes - a.storageBytes)
    .map((project, index) => ({ project, rank: index + 1 }))
    .filter(({ project }) => project.name.toLowerCase().includes(query));
}
