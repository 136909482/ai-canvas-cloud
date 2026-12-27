import { useEffect, useState } from "react";
import {
  ImageIcon,
  LocateFixed,
  RotateCcw,
  Trash2,
  Video,
  XCircle,
} from "lucide-react";
import { summarizeImagePrompt } from "@/features/canvasGeneration/generatedImageTitle";
import {
  cancelQueuedGenerateTask,
  removeGenerateTask,
  retryGenerateTask,
} from "@/features/generateQueue/orchestrator";
import {
  canCancelQueuedTask,
  getTaskProgressLabel,
} from "@/features/generateQueue/taskQueueView";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import type { GenerateTask } from "@/types";
import styles from "./ActivityPanel.module.css";

type TaskQueueTaskRowProps = {
  task: GenerateTask;
  model: { name: string; source: string; price?: number | null };
  queuePosition?: number;
  otherProject: string | null;
  onLocateResult: (task: GenerateTask) => void;
};

function Duration({ task }: { task: GenerateTask }) {
  const [now, setNow] = useState(() => Date.now());
  const active = task.status === "running" || task.status === "queued";
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  const start = task.startedAt || task.createdAt;
  const seconds = Math.floor(
    Math.max((task.finishedAt ?? (active ? now : start)) - start, 0) / 1000,
  );
  return (
    <span
      className={styles.duration}
      title={task.status === "queued" ? "等待时长" : "任务耗时"}
    >
      {String(Math.floor(seconds / 60)).padStart(2, "0")}:
      {String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

export function TaskQueueTaskRow({
  task,
  model,
  queuePosition,
  otherProject,
  onLocateResult,
}: TaskQueueTaskRowProps) {
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const video = task.kind === "video";
  const done = task.status === "done";
  const failed = task.status === "error";
  const saving = failed && !video && task.phase === "persisting";
  const retryLabel = saving ? "继续保存结果" : "重试任务";
  const cancelLabel =
    task.status === "running" ? "取消平台任务" : "取消排队任务";
  const title =
    summarizeImagePrompt(task.prompt) ||
    (video ? "视频生成" : "图片生成") + " #" + task.displayId;
  const progress = getTaskProgressLabel(task);
  const stateLabel = queuePosition
    ? `排队 #${queuePosition}`
    : saving
      ? "保存失败"
      : failed && task.officialTerminalStatus === "canceled"
        ? "已取消"
        : task.status === "running" && task.phase === "polling"
          ? "生成中"
          : progress;

  async function act(action: "cancel" | "retry" | "remove") {
    const { confirm, notify } = useFeedbackStore.getState();
    setBusy(true);
    try {
      if (action === "cancel") await cancelQueuedGenerateTask(task.id);
      else if (action === "retry") retryGenerateTask(task.id);
      else {
        if (
          saving &&
          !(await confirm({
            title: "移除未保存的结果？",
            message: "移除这项任务后，将无法继续保存生成结果。",
            tone: "danger",
            confirmLabel: "移除",
          }))
        )
          return;
        await removeGenerateTask(task.id);
      }
    } catch {
      notify({
        tone: "error",
        title:
          action === "cancel"
            ? "未能取消任务，请检查任务状态"
            : "操作失败，请重试",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <li
      data-testid={`task-row-${task.id}`}
      className={styles.task}
      data-status={task.status}
    >
      <div className={styles.taskLine}>
        <button
          type="button"
          className={styles.summary}
          aria-expanded={expanded}
          title={expanded ? "收起详情" : "查看任务详情"}
          data-testid={failed ? `error-task-${task.id}` : undefined}
          onClick={() => setExpanded(!expanded)}
        >
          {video ? (
            <Video size={14} aria-label="视频" />
          ) : (
            <ImageIcon size={14} aria-label="图片" />
          )}
          <span className={expanded ? "wrap-anywhere" : "truncate"}>
            {title}
          </span>
          <Duration task={task} />
          <span
            className={styles.status}
            title={
              queuePosition
                ? `排队第 ${queuePosition} 位`
                : task.status === "running"
                  ? progress
                  : undefined
            }
          >
            {stateLabel}
          </span>
        </button>
        {!otherProject &&
          (done && task.previewNodeId ? (
            <button
              className={styles.action}
              type="button"
              aria-label="定位生成结果"
              title="定位生成结果"
              data-testid={`locate-task-result-${task.id}`}
              onClick={() => onLocateResult(task)}
            >
              <LocateFixed size={14} />
            </button>
          ) : failed ? (
            <button
              className={styles.action}
              type="button"
              disabled={busy}
              aria-label={retryLabel}
              title={retryLabel}
              data-testid={`retry-task-${task.id}`}
              onClick={() => void act("retry")}
            >
              <RotateCcw size={14} />
            </button>
          ) : canCancelQueuedTask(task) ? (
            <button
              className={styles.action}
              type="button"
              disabled={busy}
              aria-label={cancelLabel}
              title={cancelLabel}
              data-testid={`cancel-task-${task.id}`}
              onClick={() => void act("cancel")}
            >
              <XCircle size={14} />
            </button>
          ) : null)}
      </div>
      {expanded && (
        <div className={styles.details}>
          <p>
            {[
              otherProject,
              model.source,
              model.name !== model.source && model.name,
              task.resolution,
              task.ratio,
              video && task.videoDuration,
              model.price && `当前单价 ${model.price} 积分`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {failed && task.errorMsg && <p role="alert">{task.errorMsg}</p>}
          <div className="flex items-center justify-between">
            <span>#{task.displayId}</span>
            {(done || failed) && !otherProject && (
              <button
                className={styles.action}
                data-danger
                type="button"
                disabled={busy}
                aria-label="移除任务"
                onClick={() => void act("remove")}
              >
                <Trash2 size={12} />
                移除
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
