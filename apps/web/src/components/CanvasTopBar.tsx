import { MenuSurface } from "@/components/MenuSurface";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  CloudOff,
  Loader2,
  Plus,
  Timer,
} from "lucide-react";
import { hasInterruptibleSynchronousImageTask } from "@/features/generateQueue/taskQueueView";
import { TooltipIconButton } from "@/components/TooltipIconButton";
import { getProjectManagerStatusView } from "@/features/projectManager/projectManagerStatus";
import { saveBeforeNavigation } from "@/features/projectManager/saveBeforeNavigation";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import { useProjectDialogStore } from "@/store/useProjectDialogStore";
import { useProjectStore } from "@/store/useProjectStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useTaskQueueStore } from "@/store/useTaskQueueStore";
import { themeClasses } from "@/styles/themeClasses";
import type { ProjectPersistenceStatus } from "@/features/projectManager/persistenceStatus";

function getPersistenceIconView(status: ProjectPersistenceStatus) {
  switch (status.kind) {
    case "saving":
    case "restoring":
      return {
        Icon: Loader2,
        className: "animate-spin text-[var(--accent-violet-strong)]",
      };
    case "auto-saved":
    case "synced":
      return {
        Icon: CheckCircle2,
        className: "text-emerald-500 dark:text-emerald-300",
      };
    case "pending-autosave":
      return {
        Icon: Timer,
        className: "text-amber-500 dark:text-amber-300",
      };
    case "error":
      return {
        Icon: CloudOff,
        className: "text-red-500 dark:text-red-300",
      };
    case "storage-required":
      return {
        Icon: CloudOff,
        className: "text-amber-500 dark:text-amber-300",
      };
    case "no-project":
      return {
        Icon: CloudOff,
        className: themeClasses.textMuted,
      };
  }
}

export function CanvasTopBar() {
  const activeProject = useProjectStore((state) => state.getActiveProject());
  const projects = useProjectStore((state) => state.projects);
  const activeProjectId = useProjectStore((state) => state.activeProjectId);
  const loadProject = useProjectStore((state) => state.loadProject);
  const persistenceStatus = useProjectStore(
    useShallow((state) => state.getActivePersistenceStatus()),
  );
  const confirm = useFeedbackStore((state) => state.confirm);
  const notify = useFeedbackStore((state) => state.notify);
  const [isProjectMenuOpen, setIsProjectMenuOpen] = useState(false);
  const [isSwitchingProject, setIsSwitchingProject] = useState(false);
  const projectMenuRef = useRef<HTMLDivElement>(null);
  const projectName = activeProject?.name || "未命名项目";
  const statusView = getProjectManagerStatusView(persistenceStatus);
  const status = getPersistenceIconView(persistenceStatus);

  useEffect(() => {
    if (!isProjectMenuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!projectMenuRef.current?.contains(event.target as Node)) {
        setIsProjectMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsProjectMenuOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isProjectMenuOpen]);

  const handleReturnHome = () =>
    saveBeforeNavigation(async () => {
      window.location.assign("/");
    });

  const handleSwitchProject = async (projectId: string) => {
    if (projectId === activeProjectId || isSwitchingProject) {
      setIsProjectMenuOpen(false);
      return;
    }

    setIsSwitchingProject(true);
    try {
      if (
        hasInterruptibleSynchronousImageTask(useTaskQueueStore.getState().tasks)
      ) {
        const confirmed = await confirm({
          title: "同步生成仍在运行",
          message:
            "切换项目会中断当前同步请求，但服务商仍可能完成生成并计费。确定继续吗？",
          confirmLabel: "继续切换",
        });
        if (!confirmed) return;
      }

      if (activeProjectId) {
        try {
          await useSettingsStore
            .getState()
            .persistLocalTaskQueue(
              activeProjectId,
              useTaskQueueStore.getState().getSnapshot(),
            );
        } catch (error) {
          notify({
            tone: "error",
            title: "任务队列保存失败",
            message: error instanceof Error ? error.message : String(error),
          });
          return;
        }
      }

      await saveBeforeNavigation(async () => {
        const success = await loadProject(projectId);
        if (!success) {
          notify({
            tone: "error",
            title: "项目切换失败",
            message: "项目不可用或已被归档。",
          });
          return;
        }
        setIsProjectMenuOpen(false);
      });
    } catch (error) {
      notify({
        tone: "error",
        title: "项目切换失败",
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setIsSwitchingProject(false);
    }
  };

  // 菜单只展示最近编辑的 5 个项目；当前项目不在其中时置顶补位。
  const RECENT_PROJECT_COUNT = 5;
  const availableProjects = projects.filter((project) => !project.archivedAt);
  const recentProjects = [...availableProjects]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, RECENT_PROJECT_COUNT);
  const activeInRecent = recentProjects.some(
    (project) => project.id === activeProjectId,
  );
  const visibleProjects =
    activeInRecent || !activeProject || activeProject.archivedAt
      ? recentProjects
      : [
          activeProject,
          ...recentProjects.filter((project) => project.id !== activeProjectId),
        ].slice(0, RECENT_PROJECT_COUNT);

  const openProjectCreate = () => {
    setIsProjectMenuOpen(false);
    useProjectDialogStore.getState().openCreate();
  };

  return (
    <div
      ref={projectMenuRef}
      className={`relative flex h-9 min-w-0 items-center gap-0.5 px-1 ${themeClasses.canvasTopPanel}`}
    >
      <TooltipIconButton
        label="返回首页"
        disabled={isSwitchingProject}
        onClick={() => {
          void handleReturnHome();
        }}
        testId="return-home-button"
        tooltipAlign="start"
        className={`${themeClasses.iconButton} h-7 w-7 shrink-0 rounded-md`}
        icon={
          <img
            src="/brand/ai-canvas-mark.png"
            alt=""
            className="h-3.5 w-3.5 object-contain"
          />
        }
      />
      <span
        aria-hidden="true"
        className={`mx-0.5 h-4 w-px shrink-0 ${themeClasses.divider}`}
      />
      <button
        type="button"
        className={`flex h-7 min-w-0 max-w-36 sm:max-w-60 flex-1 items-center gap-2 rounded-md border border-transparent bg-transparent px-2 text-left text-xs font-medium ${themeClasses.textPrimary} transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-violet-soft)] disabled:cursor-not-allowed`}
        title="切换项目画布"
        aria-label={`当前项目：${projectName}，切换项目画布`}
        aria-haspopup="menu"
        aria-expanded={isProjectMenuOpen}
        onClick={() => setIsProjectMenuOpen((open) => !open)}
        disabled={isSwitchingProject}
      >
        <span className="min-w-0 truncate">{projectName}</span>
        <ChevronDown
          aria-hidden="true"
          className={`ml-auto mr-0.5 h-3.5 w-3.5 shrink-0 transition-transform ${isProjectMenuOpen ? "rotate-180" : ""}`}
        />
      </button>
      <MenuSurface
        open={isProjectMenuOpen}
        role="menu"
        aria-label="项目画布"
        className={`absolute left-9 top-[calc(100%+6px)] z-50 max-h-[min(16rem,calc(100vh-8rem))] min-w-56 max-w-[calc(100vw-1rem)] overflow-y-auto p-1 ${themeClasses.compactFloatingPanel}`}
      >
        {visibleProjects.length ? (
          visibleProjects.map((project) => (
            <button
              key={project.id}
              type="button"
              role="menuitem"
              className={`flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition hover:bg-[var(--control-bg-hover)] ${project.id === activeProjectId ? "bg-[var(--accent-violet-soft)] font-semibold" : themeClasses.textPrimary}`}
              onClick={() => void handleSwitchProject(project.id)}
              disabled={isSwitchingProject}
            >
              <span className="min-w-0 flex-1 truncate">{project.name}</span>
              {project.id === activeProjectId ? (
                <Check
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0 text-[var(--accent-violet-strong)]"
                />
              ) : null}
            </button>
          ))
        ) : (
          <span
            className={`block px-2 py-1.5 text-xs ${themeClasses.textMuted}`}
          >
            暂无可用项目
          </span>
        )}
        <div
          aria-hidden="true"
          className="my-1 h-px bg-[var(--border-subtle)]"
        />
        <button
          type="button"
          role="menuitem"
          onClick={openProjectCreate}
          disabled={isSwitchingProject}
          className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-[var(--accent-violet-strong)] transition hover:bg-[var(--control-bg-hover)]"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          新建项目
        </button>
      </MenuSurface>
      <span
        aria-hidden="true"
        className={`mx-0.5 h-4 w-px shrink-0 ${themeClasses.divider}`}
      />
      <span
        role="status"
        aria-label={statusView.label}
        title={statusView.title}
        data-testid="project-persistence-status"
        data-status-kind={persistenceStatus.kind}
        className="flex h-7 shrink-0 items-center justify-center gap-1.5 px-1"
      >
        <status.Icon
          aria-hidden="true"
          className={`h-3.5 w-3.5 ${status.className}`}
        />
        <span className="hidden text-[10px] text-[var(--text-muted)] lg:inline">
          {statusView.label}
        </span>
      </span>
    </div>
  );
}
