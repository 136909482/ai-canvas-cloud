import { getProjectManagerStatusView } from "./projectManagerStatus.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function runProjectManagerStatusTests() {
  const storageRequired = getProjectManagerStatusView({
    kind: "storage-required",
  });
  assert(
    storageRequired.label === "未配置存储",
    "project manager should explain missing storage",
  );
  assert(
    storageRequired.tone === "warning",
    "missing storage should be a warning",
  );

  const pendingAutosave = getProjectManagerStatusView({
    kind: "pending-autosave",
  });
  assert(
    pendingAutosave.label === "待自动保存",
    "project manager should distinguish pending autosave",
  );
  assert(
    pendingAutosave.tone === "warning",
    "pending autosave should be a warning",
  );

  const saved = getProjectManagerStatusView({ kind: "auto-saved", at: 1 });
  assert(
    saved.label === "已自动保存" && saved.tone === "success",
    "cloud sync completes the save",
  );
  assert(
    getProjectManagerStatusView({ kind: "synced" }).tone === "success",
    "opening a saved project should not show a warning",
  );

  const error = getProjectManagerStatusView({
    kind: "error",
    message: "write failed",
  });
  assert(
    error.label === "保存失败",
    "save errors should be visible in project manager",
  );
  assert(
    error.title === "write failed",
    "save error detail should be preserved",
  );
  assert(error.tone === "danger", "save errors should use danger tone");
}

runProjectManagerStatusTests();
