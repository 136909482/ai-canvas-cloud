import { useEffect, useState } from "react";
import type { WorkspaceUsageResponse } from "@ai-canvas-cloud/contracts";
import {
  AlertTriangle,
  Archive,
  Cloud,
  FolderOpen,
  RefreshCw,
} from "lucide-react";
import { requestCloudJson } from "@/api/cloudApiClient";
import {
  formatStorageBytes,
  rankStorageProjects,
  getStorageUsagePercentage,
  WORKSPACE_STORAGE_USAGE_INVALIDATED_EVENT,
} from "@/features/storage/storageOverview";
import { SettingsSubdialog } from "./toolbar/SettingsSubdialog";
import {
  SettingsEmpty,
  SettingsGroup,
  SettingsSearch,
} from "./toolbar/SettingsLayout";
import { useStorageDialogStore } from "@/store/useStorageDialogStore";
import { themeClasses } from "@/styles/themeClasses";

function StorageOverviewSkeleton() {
  return (
    <div className="space-y-4" aria-label="正在加载存储用量">
      <div className="h-32 animate-pulse rounded-[14px] border border-[var(--border-subtle)] bg-[var(--control-bg)]" />
      <div className="h-64 animate-pulse rounded-[14px] border border-[var(--border-subtle)] bg-[var(--control-bg)]" />
    </div>
  );
}

export function StorageSettingsPanel({ active = true }: { active?: boolean }) {
  const [query, setQuery] = useState("");
  const [usage, setUsage] = useState<WorkspaceUsageResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const refreshUsage = () => setRefreshKey((value) => value + 1);
    window.addEventListener(
      WORKSPACE_STORAGE_USAGE_INVALIDATED_EVENT,
      refreshUsage,
    );
    return () =>
      window.removeEventListener(
        WORKSPACE_STORAGE_USAGE_INVALIDATED_EVENT,
        refreshUsage,
      );
  }, []);

  useEffect(() => {
    if (!active) {
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setError(null);

    void requestCloudJson<WorkspaceUsageResponse>("/workspaces/current/usage")
      .then((response) => {
        if (!cancelled) {
          setUsage(response);
        }
      })
      .catch((requestError: unknown) => {
        if (!cancelled) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : String(requestError),
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [active, refreshKey]);

  if (isLoading && !usage) {
    return <StorageOverviewSkeleton />;
  }

  if (error && !usage) {
    return (
      <section className="flex min-h-52 flex-col items-center justify-center rounded-[14px] border border-dashed border-[var(--border-subtle)] bg-[var(--control-bg)] px-6 text-center">
        <Cloud className="h-6 w-6 text-[var(--text-muted)]" />
        <h3 className={`mt-3 text-sm font-medium ${themeClasses.textPrimary}`}>
          暂时无法读取存储用量
        </h3>
        <p
          className={`mt-1 max-w-md text-xs leading-5 ${themeClasses.textMuted}`}
        >
          {error}
        </p>
        <button
          type="button"
          onClick={() => setRefreshKey((value) => value + 1)}
          className="sc-button mt-4"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          重新加载
        </button>
      </section>
    );
  }

  if (!usage) {
    return null;
  }

  const { storage, projects, unassigned } = usage;
  const percentage = getStorageUsagePercentage(
    storage.totalBytes,
    storage.quotaBytes,
  );
  const stored = getStorageUsagePercentage(
    storage.usedBytes,
    storage.quotaBytes,
  );
  const full =
    storage.quotaBytes > 0 && storage.totalBytes >= storage.quotaBytes;
  const tone = full
    ? "var(--sc-error)"
    : percentage >= 90
      ? "var(--sc-warn)"
      : "var(--sc-highlight)";
  const ranked = rankStorageProjects(projects, query);
  const breakdown = [
    { label: "已存储", amount: storage.usedBytes, color: tone },
    { label: "处理中", amount: storage.reservedBytes, color: "var(--sc-ok)" },
    { label: "可用", amount: storage.availableBytes, color: "var(--sc-track)" },
  ];
  return (
    <div aria-busy={isLoading}>
      <SettingsGroup
        title="存储概况"
        action={
          <button
            type="button"
            className="sc-icon"
            disabled={isLoading}
            aria-label="刷新存储用量"
            title="刷新存储用量"
            onClick={() => setRefreshKey((value) => value + 1)}
          >
            <RefreshCw size={15} className={isLoading ? "animate-spin" : ""} />
          </button>
        }
      >
        <div className="sc-usage">
          <div
            className="sc-ring"
            aria-label={`已占用配额 ${percentage}%`}
            role="img"
            style={{
              background: `conic-gradient(${tone} ${stored}%,var(--sc-ok) ${stored}% ${percentage}%,var(--sc-track) ${percentage}%)`,
            }}
          >
            <strong>{percentage}%</strong>
          </div>
          <div className="min-w-0">
            <p className="sc-label">
              已占用{" "}
              <strong className="ml-1 text-xl font-semibold tabular-nums">
                {formatStorageBytes(storage.totalBytes)}
              </strong>
              <span className="ml-1 text-xs text-[var(--text-muted)]">
                / {formatStorageBytes(storage.quotaBytes)}
              </span>
            </p>
            <dl className="sc-breakdown">
              {breakdown.map(({ label, amount, color }) => (
                <div key={label}>
                  <dt>
                    <i style={{ background: color }} />
                    {label}
                  </dt>
                  <dd>{formatStorageBytes(amount)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
        {percentage >= 90 && (
          <p className="mt-2 flex gap-2 text-xs leading-5 text-[var(--sc-warn)]">
            <AlertTriangle className="mt-0.5 shrink-0" size={15} />
            {full ? "存储空间已满。" : "存储空间即将用满。"}
            删除项目或文件后，空间将在资产回收完成后释放。
          </p>
        )}
        {error && (
          <p role="alert" className="sc-error">
            刷新失败，当前显示上次的用量。{error}
          </p>
        )}
      </SettingsGroup>
      <SettingsGroup
        title={`项目占用排行 · ${projects.length}`}
        action={
          projects.length > 0 && (
            <SettingsSearch
              label="搜索项目"
              value={query}
              onChange={setQuery}
            />
          )
        }
      >
        {projects.length === 0 ? (
          <SettingsEmpty>
            <FolderOpen size={20} className="mx-auto mb-3" />
            还没有项目
          </SettingsEmpty>
        ) : !ranked.length ? (
          <SettingsEmpty>没有匹配的项目</SettingsEmpty>
        ) : (
          <ol aria-label="按存储用量从高到低">
            {ranked.map(({ project, rank }) => {
              const share = getStorageUsagePercentage(
                project.storageBytes,
                storage.quotaBytes,
              );
              return (
                <li
                  key={project.projectId}
                  value={rank}
                  className="sc-storage-item"
                >
                  <span className="text-xs tabular-nums text-[var(--text-muted)]">
                    {String(rank).padStart(2, "0")}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="truncate font-medium"
                        title={project.name}
                      >
                        {project.name}
                      </span>
                      {project.archivedAt && (
                        <span className="sc-tag" data-tone="neutral">
                          <Archive size={12} />
                          已归档
                        </span>
                      )}
                    </div>
                    <div className="sc-hint">
                      {project.fileCount} 个文件 · {project.nodeCount} 个节点
                    </div>
                  </div>
                  <div className="sc-quota-track" aria-hidden>
                    <div style={{ width: `${share}%` }} />
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="font-medium">
                      {formatStorageBytes(project.storageBytes)}
                    </div>
                    <div className="sc-hint">
                      占配额{" "}
                      {project.storageBytes > 0 &&
                      !share &&
                      storage.quotaBytes > 0
                        ? "<0.1"
                        : share}
                      %
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {unassigned && unassigned.fileCount > 0 && (
          <p className="sc-hint">
            另有 {unassigned.fileCount} 个未关联项目的文件，占用{" "}
            {formatStorageBytes(
              unassigned.usedBytes + unassigned.reservedBytes,
            )}
            。
          </p>
        )}
      </SettingsGroup>
    </div>
  );
}

export function StorageSettingsDialog() {
  const { isOpen, close } = useStorageDialogStore();
  if (!isOpen) return null;
  return (
    <SettingsSubdialog
      id="storage-settings-title"
      title="存储管理"
      onClose={close}
      size="wide"
    >
      <StorageSettingsPanel />
    </SettingsSubdialog>
  );
}
