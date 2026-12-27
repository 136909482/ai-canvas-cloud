import assert from "node:assert/strict";
import test from "node:test";
import { canvasNodeRegistrations } from "@/features/nodeRegistry/protocol";
import { resetCreditBalanceRuntime } from "@/features/officialGeneration/creditRuntime";
import { platformBridge } from "@/platform";
import type { WriteWorkspaceAssetInput } from "@/platform/types";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useTaskQueueStore } from "@/store/useTaskQueueStore";
import { enqueueGenerateTask, retryGenerateTask } from "./orchestrator";
import { runGenerateTask } from "./taskExecution";

test("official mask retries reuse the upload key, resume once and stop after a project switch", async (t) => {
  const originalCanvas = useCanvasStore.getState();
  const originalQueue = useTaskQueueStore.getState();
  t.after(() => {
    useTaskQueueStore.setState(originalQueue);
    useCanvasStore.setState(originalCanvas);
    resetCreditBalanceRuntime();
  });
  const registration = canvasNodeRegistrations.generateNode.manual!;
  useCanvasStore.setState({
    nodes: [registration.build("source", { x: 0, y: 0 }, registration.size)],
    edges: [],
  });
  originalQueue.resetToEmpty();
  const baseId = crypto.randomUUID();
  const maskId = crypto.randomUUID();
  const remoteId = crypto.randomUUID();
  const taskId = enqueueGenerateTask({
    sourceNodeId: "source",
    projectId: crypto.randomUUID(),
    model: "official:public-model",
    prompt: "edit",
    operationType: "image-edit",
    sourceImageNodeId: "base",
    editImageSource: {
      sourceNodeId: "base",
      imageUrl: "blob:base",
      assetRelativePath: "cloud-assets/" + baseId,
    },
    maskImageUrl: "data:image/png;base64,AA==",
  });
  assert.ok(taskId);
  const keys: (string | undefined)[] = [];
  const calls: string[] = [];
  const masks: string[] = [];
  const identities: { clientTaskId: string; idempotencyKey: string }[] = [];
  let switchProject = false;
  t.mock.method(
    platformBridge,
    "writeWorkspaceAsset",
    async (input: WriteWorkspaceAssetInput) => {
      keys.push(input.idempotencyKey);
      if (switchProject) useTaskQueueStore.getState().resetToEmpty();
      return {
        assetId: maskId,
        relativePath: "cloud-assets/" + maskId,
        fileName: input.fileName,
        mimeType: "image/png",
      };
    },
  );
  const fetchData = globalThis.fetch;
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init?: RequestInit) => {
      if (url.startsWith("data:")) return fetchData(url);
      if (!url.includes("/official-image-tasks")) return Response.json({});
      calls.push(init?.method + " " + url);
      if (init?.method === "POST") {
        const { clientTaskId, idempotencyKey, maskAssetId } = JSON.parse(
          String(init.body),
        );
        identities.push({ clientTaskId, idempotencyKey });
        masks.push(maskAssetId);
        if (masks.length === 1) throw new Error("lost acknowledgement");
      }
      return Response.json({
        task: { id: remoteId, status: "failed", modelName: "test" },
        balance: {
          available: 10,
          reserved: 0,
          updatedAt: new Date().toISOString(),
        },
      });
    },
  );
  const queue = useTaskQueueStore.getState();
  queue.claimTask(taskId);
  await Promise.all([runGenerateTask(taskId), runGenerateTask(taskId)]);
  assert.equal(calls.length, 1);
  assert.equal(retryGenerateTask(taskId), taskId);
  queue.claimTask(taskId);
  await runGenerateTask(taskId);
  assert.deepEqual(masks, [maskId, maskId]);
  assert.equal(useTaskQueueStore.getState().tasks[0].remoteTaskId, remoteId);
  assert.equal(
    useTaskQueueStore.getState().tasks[0].officialTerminalStatus,
    "failed",
  );
  queue.replaceSnapshot(queue.getSnapshot());
  const retryId = retryGenerateTask(taskId);
  assert.ok(retryId);
  assert.notEqual(retryId, taskId);
  assert.equal(retryGenerateTask(taskId), null);
  assert.equal(retryGenerateTask(retryId), null);
  const retried = useTaskQueueStore.getState().tasks[0];
  assert.equal(useTaskQueueStore.getState().tasks.length, 1);
  assert.equal(retried.id, retryId);
  assert.equal(retried.officialTerminalStatus, null);
  assert.equal(retried.remoteTaskId, null);
  assert.equal(retried.status, "queued");
  assert.equal(
    useCanvasStore
      .getState()
      .nodes.find((node) => node.id === retried.previewNodeId)?.data.taskId,
    retryId,
  );
  queue.claimTask(retryId);
  await Promise.all([runGenerateTask(retryId), runGenerateTask(retryId)]);
  assert.deepEqual(
    keys,
    [taskId, taskId, retryId].map((id) => "official-image-mask:" + id),
  );
  assert.deepEqual(
    identities,
    [taskId, taskId, retryId].map((id) => ({
      clientTaskId: id,
      idempotencyKey: "official-image:" + id,
    })),
  );
  assert.deepEqual(calls, [
    "POST /api/v1/official-image-tasks",
    "POST /api/v1/official-image-tasks",
    "POST /api/v1/official-image-tasks",
  ]);
  switchProject = true;
  const nextId = retryGenerateTask(retryId);
  assert.ok(nextId);
  queue.claimTask(nextId);
  await runGenerateTask(nextId);
  assert.equal(keys.length, 4);
  assert.equal(calls.length, 3);
  assert.deepEqual(useTaskQueueStore.getState().tasks, []);
});

test("official polling errors resume the same request after reload, confirmed cancellations allow a new submission", async (t) => {
  const canvas = useCanvasStore.getState();
  const queue = useTaskQueueStore.getState();
  t.after(() => {
    useTaskQueueStore.setState(queue);
    useCanvasStore.setState(canvas);
    resetCreditBalanceRuntime();
  });
  const registration = canvasNodeRegistrations.generateNode.manual!;
  useCanvasStore.setState({
    nodes: [registration.build("source", { x: 0, y: 0 }, registration.size)],
    edges: [],
  });
  queue.resetToEmpty();
  const id = enqueueGenerateTask({
    sourceNodeId: "source",
    projectId: crypto.randomUUID(),
    model: "official:public-model",
    prompt: "image",
  });
  assert.ok(id);
  const remoteId = crypto.randomUUID();
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init?: RequestInit) => {
      if (!url.includes("/official-image-tasks")) return Response.json({});
      calls.push(init?.method + " " + url);
      if (calls.length === 1) throw new Error("lost connection");
      return Response.json({
        task: { id: remoteId, status: "canceled", modelName: "test" },
        balance: {
          available: 10,
          reserved: 0,
          updatedAt: new Date().toISOString(),
        },
      });
    },
  );
  queue.claimTask(id);
  queue.attachRemoteTask(id, remoteId);
  await runGenerateTask(id);
  assert.equal(retryGenerateTask(id), id);
  queue.replaceSnapshot(queue.getSnapshot());
  assert.equal(queue.claimTask(id)?.remoteTaskId, remoteId);
  await runGenerateTask(id);
  assert.deepEqual(
    calls,
    Array(2).fill("GET /api/v1/official-image-tasks/" + remoteId),
  );
  assert.equal(
    useTaskQueueStore.getState().tasks[0].officialTerminalStatus,
    "canceled",
  );
  const nextId = retryGenerateTask(id);
  assert.ok(nextId);
  assert.notEqual(nextId, id);
});
