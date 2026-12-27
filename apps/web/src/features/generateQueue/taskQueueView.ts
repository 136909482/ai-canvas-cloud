import type { GenerateTask } from "@/types";
import { isOfficialModelReference } from "@/features/officialGeneration/modelReference";

export type TaskQueueFilter = "all" | "active" | "finished" | "done" | "error";

export function filterTaskQueueTasks(
  tasks: GenerateTask[],
  filter: TaskQueueFilter,
) {
  if (filter === "all") {
    return tasks;
  }

  if (filter === "done" || filter === "error") {
    return tasks.filter((task) => task.status === filter);
  }
  const active = filter === "active";
  return tasks.filter(
    (task) =>
      (task.status === "queued" || task.status === "running") === active,
  );
}

export function buildTaskQueueView(tasks: GenerateTask[]) {
  const running = tasks.filter((task) => task.status === "running");
  const queued = tasks
    .filter((task) => task.status === "queued")
    .sort((left, right) => left.createdAt - right.createdAt);
  const finished = filterTaskQueueTasks(tasks, "finished").sort(
    (left, right) =>
      (right.finishedAt ?? right.createdAt) -
      (left.finishedAt ?? left.createdAt),
  );
  const positions = new Map<string, number>();
  const waiting = { image: 0, video: 0 };
  for (const task of queued) positions.set(task.id, ++waiting[task.kind]);
  return {
    ordered: [...running, ...queued, ...finished],
    positions,
    activeCount: running.length + queued.length,
    doneCount: filterTaskQueueTasks(finished, "done").length,
    errorCount: filterTaskQueueTasks(finished, "error").length,
    runningImages: running.filter((task) => task.kind === "image").length,
    runningVideos: running.filter((task) => task.kind === "video").length,
  };
}

export function getTaskProgressLabel(task: GenerateTask) {
  if (task.status === "queued") return "排队中";
  if (task.status === "done") return "已完成";
  if (task.status === "error") return "失败";
  if (task.phase === "polling") return "服务商生成中";
  if (task.phase === "persisting") return "保存中";
  return "请求中";
}

export function hasInterruptibleSynchronousImageTask(tasks: GenerateTask[]) {
  return tasks.some(
    (task) =>
      task.kind === "image" &&
      task.status === "running" &&
      task.phase !== "persisting" &&
      task.executionMode !== "polling" &&
      !task.remoteTaskId,
  );
}

export function canCancelQueuedTask(task: GenerateTask) {
  return (
    (task.status === "queued" &&
      task.phase !== "polling" &&
      task.phase !== "persisting" &&
      !task.remoteTaskId) ||
    (task.status === "running" &&
      task.phase === "polling" &&
      Boolean(task.remoteTaskId) &&
      isOfficialModelReference(task.model))
  );
}
