import {
  SettingsEmpty,
  SettingsSearch,
} from "@/components/toolbar/SettingsLayout";
import {
  filterTaskRecords,
  TASK_TYPE_LABELS,
  TASK_STATUS_LABELS,
  FAILURE_LABELS,
  formatTaskDuration,
} from "./taskRecordFilters";
import { TaskRecordStatus } from "./TaskRecordStatus";
import { useCallback, useEffect, useState } from "react";
import {
  ChevronRight,
  History,
  Loader2,
  RefreshCw,
  ImageIcon,
  Video,
  MessageSquareText,
} from "lucide-react";
import type {
  GenerationTaskRecordSummary,
  GenerationTaskRecordsResponse,
} from "@ai-canvas-cloud/contracts";
import { CloudApiError } from "@/api/cloudApiClient";
import { backfillTerminalTaskRecords } from "@/features/taskRecords";
import { useTaskQueueStore } from "@/store/useTaskQueueStore";
import { fetchTaskRecords } from "./api";
import { TaskRecordDetailDialog } from "./TaskRecordDetailDialog";

const icons = { text: MessageSquareText, image: ImageIcon, video: Video };
const day = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "long",
  day: "numeric",
});
const clock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function TaskRecordsPanel() {
  const [items, setItems] = useState<GenerationTaskRecordSummary[]>([]);
  const [category, setCategory] = useState<
    GenerationTaskRecordSummary["category"] | "all"
  >("all");
  const [status, setStatus] = useState<
    GenerationTaskRecordSummary["status"] | "all"
  >("all");
  const [query, setQuery] = useState("");
  const visible = filterTaskRecords(items, category, status, query);
  const filtered = category !== "all" || status !== "all" || !!query;
  const groups = new Map<string, GenerationTaskRecordSummary[]>();
  for (const record of visible) {
    const key = day.format(new Date(record.completedAt));
    const group = groups.get(key);
    if (group) group.push(record);
    else groups.set(key, [record]);
  }
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailRecord, setDetailRecord] =
    useState<GenerationTaskRecordSummary | null>(null);

  const load = useCallback(async (cursor: string | null = null) => {
    if (cursor) {
      setLoadingMore(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const response: GenerationTaskRecordsResponse =
        await fetchTaskRecords(cursor);
      setItems((current) =>
        cursor
          ? [
              ...new Map(
                [...current, ...response.items].map((record) => [
                  record.id,
                  record,
                ]),
              ).values(),
            ]
          : response.items,
      );
      setNextCursor(response.nextCursor);
    } catch (caught) {
      setError(
        caught instanceof CloudApiError
          ? caught.message
          : "任务记录读取失败，请稍后重试。",
      );
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void backfillTerminalTaskRecords(useTaskQueueStore.getState().tasks).then(
      () => {
        if (!cancelled) void load();
      },
    );
    return () => {
      cancelled = true;
    };
  }, [load]);

  return (
    <>
      <div className="sc-task-filter">
        <SettingsSearch
          label="搜索任务标题"
          value={query}
          onChange={setQuery}
        />
        <select
          className="sc-select"
          aria-label="任务类型"
          value={category}
          onChange={(e) => setCategory(e.target.value as typeof category)}
        >
          <option value="all">全部类型</option>
          {Object.entries(TASK_TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="sc-select"
          aria-label="任务状态"
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
        >
          <option value="all">全部状态</option>
          {Object.entries(TASK_STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="sc-button"
          disabled={!filtered}
          onClick={() => {
            setQuery("");
            setStatus("all");
            setCategory("all");
          }}
        >
          重置
        </button>
        <button
          type="button"
          className="sc-icon"
          onClick={() => void load()}
          disabled={loading || loadingMore}
          aria-label="刷新任务记录"
          title="刷新任务记录"
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
        </button>
      </div>
      {error && (
        <p className="sc-error mt-3" role="alert">
          {error}
        </p>
      )}
      {loading ? (
        <SettingsEmpty>
          <Loader2 className="inline animate-spin mr-2" size={15} />
          正在读取任务记录
        </SettingsEmpty>
      ) : items.length === 0 ? (
        !error && (
          <SettingsEmpty>
            <History size={22} className="mx-auto mb-3" />
            还没有任务记录
            <br />
            在画布中发起生成任务后，脱敏记录会保存在这里。
          </SettingsEmpty>
        )
      ) : (
        <>
          <p role="status" className="sc-hint pt-2">
            已加载 {items.length} 条记录
            {filtered && ` · 匹配 ${visible.length} 条`}
          </p>
          {!visible.length && (
            <SettingsEmpty>已加载的记录中没有匹配的任务</SettingsEmpty>
          )}
          {Array.from(groups, ([date, records]) => (
            <section key={date} className="mt-5">
              <div className="sc-record sc-date">
                <h3>{date}</h3>
                <span>状态</span>
                <span>耗时</span>
                <span>完成时间</span>
              </div>
              {records.map((item) => {
                const Icon = icons[item.category];
                const note =
                  item.status === "succeeded"
                    ? `${item.resultCount} 个结果`
                    : item.status === "failed" && item.failureCategory
                      ? FAILURE_LABELS[item.failureCategory]
                      : null;
                return (
                  <button
                    key={item.id}
                    className="sc-record"
                    type="button"
                    onClick={() => setDetailRecord(item)}
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span
                        className="sc-record-type"
                        data-type={item.category}
                      >
                        <Icon size={16} />
                      </span>
                      <span className="min-w-0">
                        <span
                          className="block truncate font-medium"
                          title={item.title}
                        >
                          {item.title}
                        </span>
                        <span className="sc-hint block truncate">
                          {TASK_TYPE_LABELS[item.category]}
                          {note && ` · ${note}`}
                        </span>
                      </span>
                    </span>
                    <TaskRecordStatus status={item.status} />
                    <span className="sc-duration">
                      {formatTaskDuration(item.durationMs)}
                    </span>
                    <time dateTime={item.completedAt}>
                      {clock.format(new Date(item.completedAt))}
                    </time>
                    <ChevronRight size={14} />
                  </button>
                );
              })}
            </section>
          ))}
          {nextCursor && (
            <div className="flex justify-center py-4">
              <button
                className="sc-button"
                type="button"
                disabled={loadingMore}
                onClick={() => void load(nextCursor)}
              >
                {loadingMore ? "加载中…" : "加载更多"}
              </button>
            </div>
          )}
        </>
      )}
      {detailRecord && (
        <TaskRecordDetailDialog
          record={detailRecord}
          onClose={() => setDetailRecord(null)}
        />
      )}
    </>
  );
}
