import assert from "node:assert/strict";
import test from "node:test";
import {
  canCancelQueuedTask,
  filterTaskQueueTasks,
  getTaskProgressLabel,
  buildTaskQueueView,
  hasInterruptibleSynchronousImageTask,
} from "./taskQueueView.ts";
import type { GenerateTask } from "@/types";

function task(id: string, status: GenerateTask["status"]): GenerateTask {
  return {
    id,
    displayId: id,
    projectId: "project-1",
    kind: "image",
    sourceNodeId: "source-1",
    previewNodeId: "preview-1",
    model: "gpt-image-2",
    prompt: "",
    negativePrompt: "",
    ratio: "1:1",
    resolution: "1K",
    operationType: "text-to-image",
    sourceImageNodeId: null,
    maskImageUrl: null,
    apiProfileId: null,
    apiProfileName: null,
    provider: "openai",
    referenceImages: [],
    inputFidelity: null,
    quality: null,
    googleSearch: false,
    googleImageSearch: false,
    videoMode: null,
    videoDuration: null,
    resultImageAsset: null,
    resultVideoAsset: null,
    status,
    errorMsg: "",
    remoteTaskId: null,
    remoteStatus: null,
    createdAt: 1,
    startedAt: 0,
    finishedAt: null,
  };
}

test("task queue filters preserve active and finished task boundaries", () => {
  const tasks = [
    task("queued", "queued"),
    task("running", "running"),
    task("done", "done"),
    task("error", "error"),
  ];

  assert.deepEqual(
    filterTaskQueueTasks(tasks, "all").map((item) => item.id),
    ["queued", "running", "done", "error"],
  );
  assert.deepEqual(
    filterTaskQueueTasks(tasks, "active").map((item) => item.id),
    ["queued", "running"],
  );
  assert.deepEqual(
    filterTaskQueueTasks(tasks, "finished").map((item) => item.id),
    ["done", "error"],
  );
  assert.deepEqual(filterTaskQueueTasks(tasks, "done"), [tasks[2]]);
  assert.deepEqual(filterTaskQueueTasks(tasks, "error"), [tasks[3]]);
});

test("queue positions are FIFO within each task lane", () => {
  const firstImage = { ...task("image-1", "queued"), createdAt: 10 };
  const video = {
    ...task("video-1", "queued"),
    kind: "video" as const,
    createdAt: 11,
  };
  const secondImage = { ...task("image-2", "queued"), createdAt: 12 };

  const { positions } = buildTaskQueueView([secondImage, video, firstImage]);
  assert.equal(positions.get("image-1"), 1);
  assert.equal(positions.get("image-2"), 2);
  assert.equal(positions.get("video-1"), 1);
});

test("the queue lists running work, then FIFO, then latest completions without changing the store", () => {
  const tasks = [
    { ...task("old", "done"), createdAt: 4, finishedAt: 8 },
    { ...task("second", "queued"), createdAt: 3 },
    { ...task("latest", "error"), createdAt: 1, finishedAt: 9 },
    task("running", "running"),
    task("first", "queued"),
  ];
  const view = buildTaskQueueView(tasks);
  assert.deepEqual(
    view.ordered.map((item) => item.id),
    ["running", "first", "second", "latest", "old"],
  );
  assert.equal(tasks[0].id, "old");
  assert.equal(view.positions.size, 2);
  assert.equal(view.activeCount, 3);
  assert.equal(view.runningImages, 1);
  assert.equal(view.runningVideos, 0);
  assert.equal(view.doneCount, 1);
  assert.equal(view.errorCount, 1);
});

test("task progress labels expose requesting, polling, and persisting phases", () => {
  assert.equal(
    getTaskProgressLabel({
      ...task("requesting", "running"),
      phase: "requesting",
    }),
    "请求中",
  );
  assert.equal(
    getTaskProgressLabel({
      ...task("polling", "running"),
      phase: "polling",
    }),
    "服务商生成中",
  );
  assert.equal(
    getTaskProgressLabel({
      ...task("persisting", "running"),
      phase: "persisting",
    }),
    "保存中",
  );
});

test("only an in-flight synchronous image request needs an interruption warning", () => {
  const synchronous = {
    ...task("sync", "running"),
    phase: "requesting" as const,
    executionMode: "sync" as const,
  };
  const polling = {
    ...task("polling", "running"),
    phase: "polling" as const,
    executionMode: "polling" as const,
    remoteTaskId: "remote-1",
  };
  const persisting = {
    ...task("persisting", "running"),
    phase: "persisting" as const,
    executionMode: "sync" as const,
  };

  assert.equal(hasInterruptibleSynchronousImageTask([synchronous]), true);
  assert.equal(
    hasInterruptibleSynchronousImageTask([polling, persisting]),
    false,
  );
});

test("queue cancellation cannot discard remote or pending-save results", () => {
  assert.equal(canCancelQueuedTask(task("new", "queued")), true);
  assert.equal(
    canCancelQueuedTask({
      ...task("remote", "queued"),
      phase: "polling",
      remoteTaskId: "remote-1",
    }),
    false,
  );
  assert.equal(
    canCancelQueuedTask({
      ...task("persisting", "queued"),
      phase: "persisting",
    }),
    false,
  );
});

test("a queued official server task remains cancelable for credit release", () => {
  assert.equal(
    canCancelQueuedTask({
      ...task("official", "running"),
      model: "official:123e4567-e89b-42d3-a456-426614174000",
      phase: "polling",
      remoteTaskId: "123e4567-e89b-42d3-a456-426614174001",
    }),
    true,
  );
});
