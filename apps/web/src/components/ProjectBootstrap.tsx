import { useEffect, useState } from "react";
import { platformBridge } from "@/platform";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useProjectStore } from "@/store/useProjectStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useTaskQueueStore } from "@/store/useTaskQueueStore";
import { useAuthStore } from "@/features/auth/useAuthStore";
import { CloudApiError } from "@/api/cloudApiClient";
import {
  createAutosaveTimer,
  flushSettledDrag,
  hasCanvasEdit,
  hasGraphDeletion,
  isEditingGeometry,
} from "@/features/projectManager/projectAutosave";
import { hasInterruptibleSynchronousImageTask } from "@/features/generateQueue/taskQueueView";
import { themeClasses } from "@/styles/themeClasses";
import {
  describeLaunch,
  launchKey,
  readLaunch,
} from "@/features/home/homeActions";
import { buildStarterCanvas } from "@/store/configuredNode";

const AUTOSAVE_RETRY_MS = 5_000;
const PROJECT_BOOTSTRAP_TIMEOUT_MS = 12_000;

export function ProjectBootstrap() {
  const userId = useAuthStore((state) => state.session?.user.id ?? null);
  const workspaceId = useAuthStore(
    (state) => state.session?.workspace.id ?? null,
  );
  const isReady = useProjectStore((state) => state.isReady);
  const hasHydrated = useProjectStore((state) => state.hasHydrated);
  const activeProjectId = useProjectStore((state) => state.activeProjectId);
  const ensureInitialized = useProjectStore((state) => state.ensureInitialized);
  const persistWorkspaceFile = useProjectStore(
    (state) => state.persistWorkspaceFile,
  );
  const autosaveIntervalMs = useSettingsStore(
    (state) => state.config.storage.autosaveIntervalMs,
  );
  const workspaceConfigured = useSettingsStore(
    (state) => state.runtime.workspaceConfigured,
  );
  const settingsHydrated = useSettingsStore((state) => state.runtime.hydrated);
  const setWorkspaceRuntimeStatus = useSettingsStore(
    (state) => state.setWorkspaceRuntimeStatus,
  );
  const hydrateFromWorkspace = useSettingsStore(
    (state) => state.hydrateFromWorkspace,
  );
  const hydrateLocalVault = useSettingsStore(
    (state) => state.hydrateLocalVault,
  );
  const persistLocalTaskQueue = useSettingsStore(
    (state) => state.persistLocalTaskQueue,
  );
  const vaultPersistence = useSettingsStore(
    (state) => state.runtime.vaultPersistence,
  );
  const vaultUserId = useSettingsStore((state) => state.runtime.vaultUserId);
  const [retryCount, setRetryCount] = useState(0);
  const [bootstrapState, setBootstrapState] = useState<
    "idle" | "loading" | "error" | "timed-out"
  >("idle");
  const [projectId] = useState(() =>
    window.location.pathname === "/canvas"
      ? new URLSearchParams(window.location.search).get("projectId")
      : null,
  );

  useEffect(() => {
    if (!userId || !workspaceId) {
      setBootstrapState("idle");
      return;
    }

    let cancelled = false;
    setBootstrapState("loading");
    const timeoutId = window.setTimeout(() => {
      if (!cancelled) setBootstrapState("timed-out");
    }, PROJECT_BOOTSTRAP_TIMEOUT_MS);

    void (async () => {
      try {
        const status = await platformBridge.getWorkspaceStatus();
        if (cancelled) return;
        setWorkspaceRuntimeStatus({
          configured: status.configured,
          directoryName: status.directoryName,
          permission: status.permission,
        });
      } catch (error) {
        if (cancelled) return;
        if (projectId !== null) throw error;
        setWorkspaceRuntimeStatus({
          configured: false,
          directoryName: "",
          permission: "prompt",
        });
      }

      if (cancelled) return;
      await hydrateFromWorkspace(userId, workspaceId);
      if (cancelled) return;
      await hydrateLocalVault(userId);
      if (cancelled) return;
      const session = useAuthStore.getState().session;
      if (
        !session ||
        session.user.id !== userId ||
        session.workspace.id !== workspaceId
      )
        return;
      const key = projectId ? launchKey(session, projectId) : null;
      const intent = key ? readLaunch(key) : null;
      const launch = intent ? describeLaunch(intent) : null;
      await ensureInitialized(
        projectId === null
          ? undefined
          : {
              projectId,
              activeOnly: true,
              initialCanvas: launch?.node
                ? () => {
                    if (cancelled || !launch.node)
                      throw new Error("已取消初始化");
                    return buildStarterCanvas(
                      launch.node,
                      projectId,
                      launch.prompt,
                    );
                  }
                : undefined,
            },
      );
      if (!cancelled) {
        if (
          key &&
          intent &&
          projectId &&
          useProjectStore.getState().activeProjectId === projectId
        ) {
          sessionStorage.removeItem(key);
          const canvas = useCanvasStore.getState();
          if (canvas.nodes.some((node) => node.id === projectId))
            canvas.selectNode(projectId);
        }
        setBootstrapState("idle");
      }
    })()
      .catch(() => {
        if (!cancelled) setBootstrapState("error");
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [
    ensureInitialized,
    hydrateFromWorkspace,
    hydrateLocalVault,
    retryCount,
    projectId,
    setWorkspaceRuntimeStatus,
    userId,
    workspaceId,
  ]);

  useEffect(() => {
    if (!activeProjectId) {
      return;
    }

    const handleRunningGenerationBeforeUnload = (event: BeforeUnloadEvent) => {
      if (
        !hasInterruptibleSynchronousImageTask(
          useTaskQueueStore.getState().tasks,
        )
      ) {
        return;
      }

      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener(
      "beforeunload",
      handleRunningGenerationBeforeUnload,
    );
    return () => {
      window.removeEventListener(
        "beforeunload",
        handleRunningGenerationBeforeUnload,
      );
    };
  }, [activeProjectId]);

  useEffect(() => {
    if (!settingsHydrated || !hasHydrated || !isReady || !activeProjectId)
      return;

    let disposed = false;
    let retryMs = AUTOSAVE_RETRY_MS;
    const isCurrent = () => {
      const project = useProjectStore.getState();
      return (
        !disposed &&
        project.isReady &&
        project.activeProjectId === activeProjectId
      );
    };
    const timer = createAutosaveTimer(runAutosave, autosaveIntervalMs);

    function runAutosave() {
      const project = useProjectStore.getState();
      if (
        !isCurrent() ||
        !workspaceConfigured ||
        !project.autosavePending ||
        project.getActivePersistenceConflict() ||
        isEditingGeometry(useCanvasStore.getState())
      )
        return;
      void persistWorkspaceFile().then(
        () => {
          retryMs = AUTOSAVE_RETRY_MS;
        },
        (error) => {
          if (
            !isCurrent() ||
            useProjectStore.getState().getActivePersistenceConflict()
          )
            return;
          const transient =
            error instanceof TypeError ||
            (error instanceof CloudApiError &&
              (error.status === 408 ||
                error.status === 429 ||
                error.status >= 500));
          if (transient) {
            timer.schedule(retryMs);
            retryMs = Math.min(retryMs * 2, 60_000);
          }
        },
      );
    }

    const unsubscribeCanvas = useCanvasStore.subscribe((state, previous) => {
      if (
        !isCurrent() ||
        isEditingGeometry(state) ||
        !hasCanvasEdit(state, previous)
      )
        return;
      if (!useProjectStore.getState().autosavePending) {
        useProjectStore.setState({ autosavePending: true });
      }
      timer.schedule(hasGraphDeletion(state, previous) ? 0 : undefined);
    });
    if (useProjectStore.getState().autosavePending) timer.schedule();

    const flushAutosave = () => {
      if (!isCurrent()) return;
      flushSettledDrag();
      timer.cancel();
      runAutosave();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushAutosave();
    };
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      flushAutosave();
      const project = useProjectStore.getState();
      if (!project.autosavePending && !project.isPersisting) return;
      event.preventDefault();
      event.returnValue = "";
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", flushAutosave);
    window.addEventListener("pagehide", flushAutosave);
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      disposed = true;
      unsubscribeCanvas();
      timer.cancel();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", flushAutosave);
      window.removeEventListener("pagehide", flushAutosave);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [
    activeProjectId,
    autosaveIntervalMs,
    hasHydrated,
    isReady,
    persistWorkspaceFile,
    settingsHydrated,
    workspaceConfigured,
  ]);

  useEffect(() => {
    if (
      !settingsHydrated ||
      !hasHydrated ||
      !isReady ||
      !activeProjectId ||
      !vaultUserId
    ) {
      return;
    }

    const persistCurrentTaskQueue = () => {
      void persistLocalTaskQueue(
        activeProjectId,
        useTaskQueueStore.getState().getSnapshot(),
      ).catch(() => undefined);
    };

    persistCurrentTaskQueue();
    const unsubscribe = useTaskQueueStore.subscribe(persistCurrentTaskQueue);
    return unsubscribe;
  }, [
    activeProjectId,
    hasHydrated,
    isReady,
    persistLocalTaskQueue,
    settingsHydrated,
    vaultPersistence,
    vaultUserId,
  ]);

  if (bootstrapState === "error" || bootstrapState === "timed-out") {
    return (
      <div
        role="alert"
        className={`fixed inset-0 z-[10000] flex items-center justify-center px-4 ${themeClasses.canvas}`}
      >
        <div
          className={`w-full max-w-md rounded-xl p-6 text-center ${themeClasses.strongPanel}`}
        >
          <div
            className={`text-base font-semibold ${themeClasses.textPrimary}`}
          >
            项目加载遇到问题
          </div>
          <p className={`mt-2 text-sm leading-6 ${themeClasses.textMuted}`}>
            {bootstrapState === "timed-out"
              ? "初始化等待时间较长，可能是 Cloud 服务暂时没有响应。"
              : projectId !== null
                ? "请检查网络和项目权限。项目可能已被归档或删除。"
                : "项目初始化没有完成，可能是 Cloud 服务暂时不可用。"}
          </p>
          <a
            href="/#projects"
            className="mt-5 mr-4 inline-block text-sm underline"
          >
            返回我的项目
          </a>
          <button
            type="button"
            onClick={() => {
              useProjectStore.getState().resetForSession();
              setBootstrapState("loading");
              setRetryCount((value) => value + 1);
            }}
            className="mt-5 inline-flex h-10 items-center justify-center rounded-lg bg-violet-500 px-4 text-sm font-semibold text-white transition hover:bg-violet-400"
          >
            重新加载项目
          </button>
        </div>
      </div>
    );
  }

  return null;
}
