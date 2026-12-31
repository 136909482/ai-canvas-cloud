import type { ProjectPersistenceStatus } from "./persistenceStatus";

export type ProjectManagerStatusTone =
  "neutral" | "success" | "warning" | "danger" | "info";

export interface ProjectManagerStatusView {
  label: string;
  title: string;
  tone: ProjectManagerStatusTone;
}

export function getProjectManagerStatusView(
  status: ProjectPersistenceStatus,
): ProjectManagerStatusView {
  switch (status.kind) {
    case "no-project":
      return {
        label: "无项目",
        title: "当前没有打开项目。",
        tone: "neutral",
      };
    case "restoring":
      return {
        label: "恢复中",
        title: "正在恢复项目画布和任务队列。",
        tone: "info",
      };
    case "storage-required":
      return {
        label: "未配置存储",
        title: "云端存储暂未就绪，项目当前无法保存。",
        tone: "warning",
      };
    case "saving":
      return {
        label: "保存中",
        title: "正在将画布改动同步到云端。",
        tone: "info",
      };
    case "error":
      return {
        label: "保存失败",
        title: status.message,
        tone: "danger",
      };
    case "pending-autosave":
      return {
        label: "待自动保存",
        title: "当前改动尚未同步到云端，等待下一次自动保存。",
        tone: "warning",
      };
    case "auto-saved":
      return {
        label: "已自动保存",
        title: `已在 ${new Date(status.at).toLocaleString("zh-CN")} 自动同步到云端。`,
        tone: "success",
      };
    case "synced":
      return {
        label: "已同步",
        title: "画布已与云端同步，后续改动会自动保存。",
        tone: "success",
      };
  }
}
