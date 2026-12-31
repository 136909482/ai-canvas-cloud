import assert from "node:assert/strict";
import test from "node:test";
import { createSerialSaveQueue, flushProjectSaves } from "./serialSave.ts";

test("navigation flushes results arriving during a save without creating checkpoints", async () => {
  const calls: unknown[] = [];
  await flushProjectSaves(
    async (options) => {
      calls.push(options);
      return "saved";
    },
    () => calls.length < 2,
  );
  assert.deepEqual(calls, [{ checkpoint: false }, { checkpoint: false }]);
});

test("failed or unconfigured saves block the navigation continuation", async () => {
  let navigated = false;
  await assert.rejects(async () => {
    await flushProjectSaves(
      async () => {
        throw new Error("409 PROJECT_VERSION_CONFLICT");
      },
      () => false,
    );
    navigated = true;
  }, /PROJECT_VERSION_CONFLICT/);
  assert.equal(navigated, false);
  await assert.rejects(
    flushProjectSaves(
      async () => "storage-required",
      () => false,
    ),
  );
});

test("queued saves read state after predecessors and recover after a rejected save", async () => {
  const queue = createSerialSaveQueue();
  let release!: () => void;
  let version = 0;
  const first = queue(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    version++;
    throw new Error("response lost");
  });
  const firstRejected = assert.rejects(first, /response lost/);
  const next = queue(async () => version);
  await Promise.resolve();
  assert.equal(version, 0);
  release();
  assert.equal(await next, 1);
  await firstRejected;
});
