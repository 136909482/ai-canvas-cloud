export type SystemUpdateState =
  "idle" | "queued" | "running" | "succeeded" | "failed";

export interface SystemRelease {
  version: string;
  commit: string;
  publishedAt: string;
  note: string;
  digest: string;
  migration: string;
  protocol: number;
  modules: Record<"web" | "admin-web" | "backend" | "database", string>;
}

export interface SystemUpdateRecord {
  requestId: string;
  action: "update" | "rollback";
  state: "failed" | "succeeded";
  startedAt: string;
  finishedAt: string;
  durationSeconds: number;
  phase: string;
  digest: string;
}

export interface SystemUpdateStatusResponse {
  current?: SystemRelease | null;
  candidate?: SystemRelease | null;
  phase?: string | null;
  rollbackAvailable?: boolean;
  durationSeconds?: number | null;
  enabled: boolean;
  state: SystemUpdateState;
  updateAvailable: boolean;
  currentDigest: string | null;
  latestDigest: string | null;
  requestId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  message: string | null;
  checkedAt: string;
}

export interface SystemUpdateRequestResponse {
  accepted: true;
  requestId: string;
  state: "queued";
}
