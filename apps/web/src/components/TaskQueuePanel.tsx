import { useEffect, useMemo, useState, type RefObject } from "react";
import { useReactFlow } from "@xyflow/react";
import { Ellipsis, History, Trash2 } from "lucide-react";
import type { OfficialModelSummary } from "@ai-canvas-cloud/contracts";
import {
  LOCAL_IMAGE_CONCURRENCY_LIMIT,
  LOCAL_VIDEO_CONCURRENCY_LIMIT,
} from "@/features/generateQueue/concurrencyPolicy";
import { clearFinishedGenerateTasks } from "@/features/generateQueue/orchestrator";
import {
  buildTaskQueueView,
  filterTaskQueueTasks,
  type TaskQueueFilter,
} from "@/features/generateQueue/taskQueueView";
import { fetchOfficialModels } from "@/features/officialGeneration/api";
import {
  parseModelSelectionRef,
  isOfficialModelReference,
} from "@/features/officialGeneration/modelReference";
import { useOfficialGenerationRuntime } from "@/features/officialGeneration/runtime";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import { useProjectStore } from "@/store/useProjectStore";
import { useSettingsDialogStore } from "@/store/useSettingsDialogStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useTaskQueueStore } from "@/store/useTaskQueueStore";
import type { GenerateTask } from "@/types";
import { ActivityPanel } from "./ActivityPanel";
import { TaskQueueTaskRow } from "./TaskQueueTaskRow";
import styles from "./ActivityPanel.module.css";

type Filter = Exclude<TaskQueueFilter, "finished">;

const filterLabels = {
  all: "全部",
  active: "进行中",
  done: "已完成",
  error: "失败",
};

function useTaskModels(tasks: GenerateTask[]) {
  const entries = useSettingsStore((state) => state.config.modelEntries);
  const runtime = useOfficialGenerationRuntime();
  const [catalog, setCatalog] = useState<OfficialModelSummary[]>();
  const hasOfficial = tasks.some((task) =>
    isOfficialModelReference(task.model),
  );
  useEffect(() => {
    if (!hasOfficial) return;
    let active = true;
    void fetchOfficialModels()
      .then(({ models }) => {
        if (active) setCatalog(models);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [hasOfficial]);

  return useMemo(() => {
    const models = new Map<string, OfficialModelSummary>();
    for (const model of [...runtime.models, ...(catalog ?? [])])
      models.set(model.id, model);
    const custom = new Map(
      entries.map((entry) => [entry.id, entry.displayName || entry.modelId]),
    );
    return (task: GenerateTask) => {
      const ref = parseModelSelectionRef(task.model);
      if (ref.source === "custom") {
        return {
          source: "我的模型",
          name: custom.get(ref.modelEntryId) || "我的模型",
        };
      }
      const model = models.get(ref.modelId);
      const resolution = task.resolution;
      const price =
        resolution === "1K" || resolution === "2K" || resolution === "4K"
          ? model?.prices[resolution]
          : undefined;
      return { source: "平台模型", name: model?.name || "平台模型", price };
    };
  }, [entries, runtime.models, catalog]);
}

export function TaskQueuePanel({
  panelRef,
  onClose,
}: {
  panelRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [toolsOpen, setToolsOpen] = useState(false);
  const tasks = useTaskQueueStore((state) => state.tasks);
  const projectId = useProjectStore((state) => state.activeProjectId);
  const projects = useProjectStore((state) => state.projects);
  const reactFlow = useReactFlow();
  const modelFor = useTaskModels(tasks);
  const view = useMemo(() => buildTaskQueueView(tasks), [tasks]);
  const visible = filterTaskQueueTasks(view.ordered, filter);
  const counts = {
    all: tasks.length,
    active: view.activeCount,
    done: view.doneCount,
    error: view.errorCount,
  };
  const finished = view.doneCount + view.errorCount;

  function locate(task: GenerateTask) {
    const preview = task.previewNodeId && reactFlow.getNode(task.previewNodeId);
    const target =
      preview && !preview.hidden
        ? preview
        : reactFlow.getNode(task.sourceNodeId);
    if (!target || target.hidden) {
      useFeedbackStore.getState().notify({ title: "画布上找不到对应节点" });
      return;
    }
    useCanvasStore.getState().selectNode(target.id);
    void reactFlow.fitView({
      nodes: [{ id: target.id }],
      padding: 0.2,
      maxZoom: 0.95,
      duration: 300,
    });
    onClose();
  }

  async function clearFinished() {
    const { confirm, notify } = useFeedbackStore.getState();
    const accepted = await confirm({
      title: "清除已结束的任务？",
      message:
        "将从列表中移除已完成和失败的任务。画布上的结果会保留，尚未保存的结果将无法继续保存。",
      confirmLabel: "清除",
      tone: "danger",
    });
    if (!accepted || useProjectStore.getState().activeProjectId !== projectId)
      return;
    try {
      await clearFinishedGenerateTasks();
    } catch {
      notify({ title: "清除任务失败，请重试", tone: "error" });
    }
  }

  return (
    <ActivityPanel<Filter>
      id="task-queue-panel"
      title="任务中心"
      compact
      subtitle={
        filter !== "all"
          ? filterLabels[filter]
          : tasks.length > 1
            ? String(tasks.length)
            : undefined
      }
      panelRef={panelRef}
      onClose={onClose}
      selected={filter}
      actions={
        <button
          type="button"
          className={styles.action}
          aria-label="更多任务操作"
          title="筛选和管理任务"
          aria-expanded={toolsOpen}
          onClick={() => setToolsOpen(!toolsOpen)}
        >
          <Ellipsis size={16} />
        </button>
      }
      toolbar={
        toolsOpen && (
          <div className={styles.tools}>
            <select
              aria-label="筛选任务"
              value={filter}
              onChange={(event) => setFilter(event.target.value as Filter)}
            >
              {(Object.keys(filterLabels) as Filter[]).map((value) => (
                <option key={value} value={value}>
                  {filterLabels[value]} · {counts[value]}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={styles.action}
              onClick={() => {
                onClose();
                useSettingsDialogStore.getState().open("tasks");
              }}
            >
              <History size={13} />
              任务记录
            </button>
            <button
              type="button"
              className={styles.action}
              disabled={!finished}
              data-testid="clear-finished-tasks"
              title="清除已完成和失败的任务"
              onClick={() => void clearFinished()}
            >
              <Trash2 size={13} />
              清除已结束
            </button>
            {tasks.length > 0 && (
              <span>
                图片并发 {view.runningImages}/{LOCAL_IMAGE_CONCURRENCY_LIMIT}
                {" · "}视频并发 {view.runningVideos}/
                {LOCAL_VIDEO_CONCURRENCY_LIMIT}
              </span>
            )}
          </div>
        )
      }
    >
      {visible.length ? (
        <ul>
          {visible.map((task) => (
            <TaskQueueTaskRow
              key={task.id}
              task={task}
              model={modelFor(task)}
              queuePosition={view.positions.get(task.id)}
              otherProject={
                task.projectId !== projectId
                  ? projects.find((project) => project.id === task.projectId)
                      ?.name || "其他项目"
                  : null
              }
              onLocateResult={locate}
            />
          ))}
        </ul>
      ) : (
        <div
          data-testid="task-queue-empty"
          className={styles.noTasks}
          role="status"
        >
          {filter === "all" ? (
            "暂无生成任务"
          ) : (
            <>
              暂无匹配的任务{" "}
              <button type="button" onClick={() => setFilter("all")}>
                查看全部
              </button>
            </>
          )}
        </div>
      )}
    </ActivityPanel>
  );
}
