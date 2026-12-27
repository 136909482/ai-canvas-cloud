import type { GenerationTaskRecordSummary } from "@ai-canvas-cloud/contracts";

type Task = Pick<GenerationTaskRecordSummary, "category" | "status"> & {
  title?: string;
};
export const TASK_TYPE_LABELS: Record<Task["category"], string> = {
  text: "文本",
  image: "图片",
  video: "视频",
};

export function filterTaskRecords<T extends Task>(
  items: readonly T[],
  category: Task["category"] | "all",
  status: Task["status"] | "all",
  query = "",
) {
  const needle = query.trim().toLowerCase();
  return items.filter(
    (item) =>
      (category === "all" || item.category === category) &&
      (status === "all" || item.status === status) &&
      (!needle || item.title?.toLowerCase().includes(needle)),
  );
}

export const TASK_STATUS_LABELS: Record<Task["status"], string> = {
  succeeded: "成功",
  failed: "失败",
  canceled: "已取消",
};
export const FAILURE_LABELS: Record<
  NonNullable<GenerationTaskRecordSummary["failureCategory"]>,
  string
> = {
  network: "网络连接失败",
  authentication: "身份验证失败",
  rate_limited: "请求过于频繁",
  upstream: "上游服务异常",
  invalid_response: "返回内容无效",
  asset_upload: "结果上传失败",
  unknown: "未知错误",
};

export function formatTaskDuration(durationMs: number) {
  if (durationMs < 1000) return `${durationMs} ms`;
  const seconds = Math.round(durationMs / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}
