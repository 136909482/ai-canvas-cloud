import {
  resolveProjectPersistenceStatus,
  type ResolveProjectPersistenceStatusInput,
} from "./persistenceStatus.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function createInput(
  overrides: Partial<ResolveProjectPersistenceStatusInput> = {},
): ResolveProjectPersistenceStatusInput {
  return {
    activeProjectId: "project-1",
    storageConfigured: true,
    isReady: true,
    isPersisting: false,
    lastPersistenceError: null,
    autosavePending: false,
    persistenceMeta: null,
    ...overrides,
  };
}

function runProjectPersistenceStatusTests() {
  assert(
    resolveProjectPersistenceStatus(createInput({ activeProjectId: null }))
      .kind === "no-project",
    "no active project should be explicit",
  );
  assert(
    resolveProjectPersistenceStatus(createInput({ isReady: false })).kind ===
      "restoring",
    "project restoration should be explicit",
  );
  assert(
    resolveProjectPersistenceStatus(createInput({ storageConfigured: false }))
      .kind === "storage-required",
    "missing workspace storage should be explicit",
  );
  assert(
    resolveProjectPersistenceStatus(
      createInput({ isPersisting: true, lastPersistenceError: "old error" }),
    ).kind === "saving",
    "saving should override stale errors",
  );

  const errorStatus = resolveProjectPersistenceStatus(
    createInput({ lastPersistenceError: "write failed" }),
  );
  assert(
    errorStatus.kind === "error" && errorStatus.message === "write failed",
    "save errors should expose the reason",
  );

  assert(
    resolveProjectPersistenceStatus(createInput({ autosavePending: true }))
      .kind === "pending-autosave",
    "persisted changes should wait for autosave",
  );
  assert(
    resolveProjectPersistenceStatus(
      createInput({ persistenceMeta: { at: 10 } }),
    ).kind === "auto-saved",
    "auto save metadata should be visible",
  );
  assert(
    resolveProjectPersistenceStatus(
      createInput({ persistenceMeta: { at: 10 }, autosavePending: true }),
    ).kind === "pending-autosave",
    "new edits must override the previous successful sync",
  );
  assert(
    resolveProjectPersistenceStatus(createInput()).kind === "synced",
    "opening an unchanged cloud project requires no manual save",
  );
}

runProjectPersistenceStatusTests();
