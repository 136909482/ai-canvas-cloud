import type {
  AdminGenerationDailySummary,
  AdminGenerationPeriodSummary,
} from "@ai-canvas-cloud/contracts";
import { formatNumber } from "./uiModel";

export function generationTrend(days: AdminGenerationDailySummary[]) {
  const rows = days.map((day) => ({
    ...day,
    label: day.date.slice(5).replace("-", "/"),
    total: day.text + day.image + day.video,
  }));
  const totals = rows.reduce(
    (sum, row) => ({
      total: sum.total + row.total,
      text: sum.text + row.text,
      image: sum.image + row.image,
      video: sum.video + row.video,
    }),
    { total: 0, text: 0, image: 0, video: 0 },
  );
  return { rows, totals };
}

export function generationQuality(
  today: AdminGenerationPeriodSummary,
  yesterday: AdminGenerationPeriodSummary,
) {
  // A period with no completed requests has no measurable success rate.
  const hasRate = today.succeeded + today.failed > 0;
  const comparable = hasRate && yesterday.succeeded + yesterday.failed > 0;
  return {
    inProgress: Math.max(
      0,
      today.requests - today.succeeded - today.failed - today.canceled,
    ),
    rate: hasRate ? today.successRate : null,
    change: comparable ? today.successRate - yesterday.successRate : null,
  };
}

export function rateComparison(change: number | null) {
  if (change === null) return "暂无可比数据";
  if (Math.abs(change) < 0.05) return "持平";
  return `${change > 0 ? "+" : ""}${Number(change.toFixed(1))} 个百分点`;
}

export function formatDuration(value: number | null) {
  if (value === null) return "—";
  if (value < 1_000) return `${formatNumber(value)} ms`;
  if (value < 60_000) return `${(value / 1_000).toFixed(1)} 秒`;
  return `${(value / 60_000).toFixed(1)} 分钟`;
}

export function quotaUsage(usedBytes: number, quotaBytes: number) {
  return quotaBytes > 0 ? (usedBytes / quotaBytes) * 100 : null;
}
