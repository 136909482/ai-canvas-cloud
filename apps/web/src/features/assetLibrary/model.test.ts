import assert from "node:assert/strict";
import test from "node:test";
import type { AssetLibraryItem } from "@ai-canvas-cloud/contracts";
import {
  appendLibraryPage,
  libraryItemToImageAsset,
  validateLibraryUpload,
} from "./model.ts";
import { saveBeforeLibraryNavigation } from "./saveBeforeNavigation.ts";
import { createSerialSaveQueue } from "../projectManager/serialSave.ts";

const item: AssetLibraryItem = {
  id: "item",
  assetId: "original",
  thumbnailAssetId: "thumbnail",
  name: "库内新名称",
  folderId: null,
  favorite: false,
  state: "active",
  collectedAt: "2026-11-05T00:00:00Z",
  updatedAt: "2026-11-05T00:00:00Z",
  trashedAt: null,
  trashExpiresAt: null,
  mimeType: "image/png",
  byteSize: 1024,
  width: 800,
  height: 600,
  source: "generated",
};

test("library reuse keeps original and thumbnail IDs and snapshots the library name", () => {
  const image = libraryItemToImageAsset(item);
  assert.equal(image.assetId, "original");
  assert.equal(image.relativePath, "cloud-assets/original");
  assert.equal(image.thumbnailRelativePath, "cloud-assets/thumbnail");
  assert.equal(image.fileName, "库内新名称");
  assert.equal(image.projectId, null);
  assert.equal(image.originalWidth, 800);
  const renamed = { ...item, name: "再次改名" };
  assert.equal(libraryItemToImageAsset(renamed).fileName, "再次改名");
  assert.equal(image.fileName, "库内新名称");
});

test("overlapping pages append once without changing the displayed order", () => {
  const second = { ...item, id: "second" };
  assert.deepEqual(
    appendLibraryPage([item], [item, second, second]).map((value) => value.id),
    ["item", "second"],
  );
});

test("upload rejects unsupported formats and quota-sized files before uploading", () => {
  for (const type of ["image/png", "image/jpeg", "image/webp"])
    assert.doesNotThrow(() =>
      validateLibraryUpload({ type, size: 50 * 1024 * 1024 }),
    );
  assert.throws(() =>
    validateLibraryUpload({ type: "image/svg+xml", size: 10 }),
  );
  assert.throws(() => validateLibraryUpload({ type: "image/png", size: 0 }));
  assert.throws(() =>
    validateLibraryUpload({ type: "image/png", size: 50 * 1024 * 1024 + 1 }),
  );
});

test("navigation flushes results arriving during a save without creating checkpoints", async () => {
  const calls: unknown[] = [];
  await saveBeforeLibraryNavigation(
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
    await saveBeforeLibraryNavigation(
      async () => {
        throw new Error("409 PROJECT_VERSION_CONFLICT");
      },
      () => false,
    );
    navigated = true;
  }, /PROJECT_VERSION_CONFLICT/);
  assert.equal(navigated, false);
  await assert.rejects(
    saveBeforeLibraryNavigation(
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
