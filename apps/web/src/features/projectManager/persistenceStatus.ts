export interface ProjectPersistenceMeta {
  at: number;
}

export type ProjectPersistenceStatus =
  | { kind: "no-project" }
  | { kind: "restoring" }
  | { kind: "storage-required" }
  | { kind: "saving" }
  | { kind: "error"; message: string }
  | { kind: "pending-autosave" }
  | { kind: "auto-saved"; at: number }
  | { kind: "synced" };

export interface ResolveProjectPersistenceStatusInput {
  activeProjectId: string | null;
  storageConfigured: boolean;
  isReady: boolean;
  isPersisting: boolean;
  lastPersistenceError: string | null;
  autosavePending: boolean;
  persistenceMeta: ProjectPersistenceMeta | null;
}

export function resolveProjectPersistenceStatus(
  input: ResolveProjectPersistenceStatusInput,
): ProjectPersistenceStatus {
  if (!input.activeProjectId) {
    return { kind: "no-project" };
  }

  if (!input.isReady) {
    return { kind: "restoring" };
  }

  if (!input.storageConfigured) {
    return { kind: "storage-required" };
  }

  if (input.isPersisting) {
    return { kind: "saving" };
  }

  if (input.lastPersistenceError) {
    return { kind: "error", message: input.lastPersistenceError };
  }

  if (input.autosavePending) {
    return { kind: "pending-autosave" };
  }

  return input.persistenceMeta
    ? { kind: "auto-saved", at: input.persistenceMeta.at }
    : { kind: "synced" };
}
