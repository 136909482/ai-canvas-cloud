import { lazy, Suspense, useEffect, useState } from "react";
import {
  handleCanvasPagePopState,
  useCanvasPage,
} from "@/features/assetLibrary/navigation";
import { ReactFlowProvider } from "@xyflow/react";
import { canvasHref } from "@/features/home/homeActions";
import { LoaderCircle, Plus } from "lucide-react";
import { AppFeedbackHost } from "@/components/AppFeedbackHost";
import { AppTooltipHost } from "@/components/AppTooltipHost";
import { Canvas } from "@/components/Canvas";
import { CanvasSaveButton, CanvasTopBar } from "@/components/CanvasTopBar";
import { CanvasGenerationBar } from "@/components/CanvasGenerationBar";
import { CanvasTextGenerationBar } from "@/components/CanvasTextGenerationBar";
import { resetTextGenerationRuntime } from "@/features/textGeneration/orchestrator";
import { FloatingToolbar } from "@/components/FloatingToolbar";
import { ProjectBootstrap } from "@/components/ProjectBootstrap";
import { ProjectConflictBanner } from "@/components/ProjectConflictBanner";
import { TaskQueueRunner } from "@/components/TaskQueueRunner";
import { ThemeProvider } from "@/components/ThemeProvider";
import { Toolbar } from "@/components/Toolbar";
import { AccountMenu } from "@/features/auth/AccountMenu";
import { LibraryBrowser } from "@/features/assetLibrary/LibraryBrowser";
import { LibraryInsertionHost } from "@/features/assetLibrary/LibraryInsertionHost";
import { registerAuthenticatedRuntimeCleanup } from "@/features/auth/useAuthStore";
import { resetCreditBalanceRuntime } from "@/features/officialGeneration/creditRuntime";
import { resetModelHealth } from "@/features/officialGeneration/modelHealth";
import { useImageEditorStore } from "@/store/useImageEditorStore";
import { useProjectDialogStore } from "@/store/useProjectDialogStore";
import { useProjectStore } from "@/store/useProjectStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { themeClasses } from "@/styles/themeClasses";

registerAuthenticatedRuntimeCleanup(() => {
  resetTextGenerationRuntime();
  resetCreditBalanceRuntime();
  resetModelHealth();
  useSettingsStore.getState().clearVaultSession();
  useProjectStore.getState().resetForSession();
});

const ImageFullscreenEditor = lazy(() =>
  import("@/components/ImageFullscreenEditor").then((module) => ({
    default: module.ImageFullscreenEditor,
  })),
);
const ProjectManagerDialog = lazy(() =>
  import("@/components/ProjectManagerDialog").then((module) => ({
    default: module.ProjectManagerDialog,
  })),
);
function ImageEditorLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[10000] flex items-center justify-center gap-3 bg-[var(--canvas-bg)] text-sm text-[var(--text-secondary)]"
    >
      <LoaderCircle className="h-5 w-5 animate-spin text-violet-400" />
      <span>正在打开图片编辑器...</span>
    </div>
  );
}

function EmptyProjectHint() {
  const openProjectDialog = useProjectDialogStore((state) => state.open);

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-4">
      <div
        className={`pointer-events-auto w-full max-w-md rounded-lg p-6 text-center ${themeClasses.strongPanel}`}
      >
        <div className={`text-lg font-semibold ${themeClasses.textPrimary}`}>
          还没有项目
        </div>
        <p className={`mt-2 text-sm leading-6 ${themeClasses.textMuted}`}>
          现在可以创建你的第一个项目。
        </p>
        <button
          type="button"
          onClick={openProjectDialog}
          data-testid="empty-project-create"
          className="mt-5 inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-violet-500 px-4 text-sm font-semibold text-white transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Plus className="h-4 w-4" />
          新建项目
        </button>
      </div>
    </div>
  );
}

function AppContent() {
  const [handToolActive, setHandToolActive] = useState(false);
  const page = useCanvasPage((state) => state.page);
  const navigating = useCanvasPage((state) => state.pending);
  useEffect(() => {
    window.addEventListener("popstate", handleCanvasPagePopState);
    return () =>
      window.removeEventListener("popstate", handleCanvasPagePopState);
  }, []);
  const hasHydrated = useProjectStore((state) => state.hasHydrated);
  const isReady = useProjectStore((state) => state.isReady);
  const activeProjectId = useProjectStore((state) => state.activeProjectId);
  const imageEditorSession = useImageEditorStore((state) => state.session);
  useEffect(() => {
    if (
      page === "canvas" &&
      isReady &&
      hasHydrated &&
      window.location.pathname === "/canvas"
    ) {
      window.history.replaceState(null, "", canvasHref(activeProjectId));
    }
  }, [activeProjectId, hasHydrated, isReady, page]);
  useEffect(() => {
    if (page !== "assets") return;
    // Native document paste listeners on empty image nodes stay asleep.
    const stopCanvasPaste = (event: ClipboardEvent) => event.stopPropagation();
    window.addEventListener("paste", stopCanvasPaste, true);
    return () => window.removeEventListener("paste", stopCanvasPaste, true);
  }, [page]);

  if (!hasHydrated || !isReady) {
    return (
      <div
        className={`flex min-h-screen items-center justify-center text-sm ${themeClasses.canvas} ${themeClasses.textMuted}`}
      >
        正在加载项目...
      </div>
    );
  }

  return (
    <ReactFlowProvider>
      <TaskQueueRunner />
      <div
        inert={page === "assets" || navigating}
        data-canvas-inactive={page === "assets" || navigating}
        aria-hidden={page === "assets" || undefined}
        className={`canvas-workspace relative h-dvh w-full overflow-clip ${themeClasses.canvas} ${page === "assets" ? "invisible pointer-events-none" : ""}`}
      >
        <Toolbar
          leftSlot={<CanvasTopBar />}
          rightSlot={
            <>
              <CanvasSaveButton />
              <AccountMenu />
            </>
          }
        />
        {page === "canvas" && (
          <FloatingToolbar
            handToolActive={handToolActive}
            onHandToolChange={setHandToolActive}
          />
        )}
        <ProjectConflictBanner />
        <Canvas handToolActive={handToolActive} />
        <CanvasGenerationBar />
        <CanvasTextGenerationBar />
        {imageEditorSession ? (
          <Suspense fallback={<ImageEditorLoadingFallback />}>
            <ImageFullscreenEditor
              key={`${imageEditorSession.nodeId}\u0000${imageEditorSession.imageUrl}`}
            />
          </Suspense>
        ) : null}
        {!activeProjectId ? <EmptyProjectHint /> : null}
      </div>
      {page === "assets" && (
        <div className="fixed inset-0 z-40">
          <LibraryBrowser />
        </div>
      )}
    </ReactFlowProvider>
  );
}

function ProjectManagerDialogHost() {
  const isOpen = useProjectDialogStore((state) => state.isOpen);

  if (!isOpen) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <ProjectManagerDialog />
    </Suspense>
  );
}

export default function AuthenticatedApp() {
  return (
    <>
      <ThemeProvider />
      <ProjectBootstrap />
      <AppContent />
      <ProjectManagerDialogHost />
      <LibraryInsertionHost />
      <AppFeedbackHost />
      <AppTooltipHost />
    </>
  );
}
