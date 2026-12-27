import { useSyncExternalStore } from "react";
import type { OfficialModelHealthResponse } from "@ai-canvas-cloud/contracts";
import { requestCloudJson } from "@/api/cloudApiClient";

type Snapshot = OfficialModelHealthResponse | "error" | null;
let snapshot: Snapshot = null;
let refreshedAt = 0;
let request: AbortController | undefined;
const listeners = new Set<() => void>();
let timer: number | undefined;

function publish(next: Snapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

export function resetModelHealth() {
  request?.abort();
  request = undefined;
  refreshedAt = 0;
  publish(null);
}

export async function refreshModelHealth() {
  if (request) return;
  const controller = new AbortController();
  request = controller;
  try {
    const data = await requestCloudJson<OfficialModelHealthResponse>(
      "/official-models/health",
      {
        signal: controller.signal,
      },
    );
    if (request !== controller) return;
    if (
      !Array.isArray(data?.models) ||
      !Number.isFinite(Date.parse(data.asOf))
    ) {
      throw new Error("Invalid model health response");
    }
    refreshedAt = Date.now();
    publish(data);
  } catch {
    if (request === controller) publish("error");
  } finally {
    if (request === controller) request = undefined;
  }
}

function onVisible() {
  if (
    !document.hidden &&
    (snapshot === "error" || Date.now() - refreshedAt >= 30_000)
  ) {
    void refreshModelHealth();
  }
}

export function invalidateModelHealth() {
  resetModelHealth();
  // The user may have opened the status page while the switch was saving.
  if (listeners.size) onVisible();
}

// All visible options and the settings panel share one timer and one request.
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    onVisible();
    document.addEventListener("visibilitychange", onVisible);
    timer = window.setInterval(onVisible, 60_000);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    }
  };
}
const getSnapshot = () => snapshot;
const empty = () => null;
export function useModelHealth() {
  return useSyncExternalStore(subscribe, getSnapshot, empty);
}

export function describeHour(rate: number | null) {
  if (rate === null) return { label: "暂无数据", tone: "empty" };
  if (rate === 0) return { label: "未成功", tone: "failed" };
  if (rate === 100) return { label: "正常", tone: "ok" };
  return { label: "有波动", tone: "mixed" };
}

export function currentModelStatus(data: Snapshot, id: string) {
  const model =
    data && data !== "error" ? data.models.find((m) => m.id === id) : null;
  if (!model) return null;
  return describeHour(model.hours.at(-1) ?? null);
}
