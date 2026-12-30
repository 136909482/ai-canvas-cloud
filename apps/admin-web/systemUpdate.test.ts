import assert from "node:assert/strict";
import test from "node:test";
import type {
  SystemUpdateRecord,
  SystemUpdateStatusResponse,
} from "@ai-canvas-cloud/contracts";
import { updateSummary } from "./src/uiModel";

const status: SystemUpdateStatusResponse = {
  enabled: true,
  state: "failed",
  updateAvailable: false,
  currentDigest: "installed",
  latestDigest: "installed",
  requestId: "previous",
  startedAt: "2026-08-19T09:11:28Z",
  finishedAt: "2026-08-19T09:11:41Z",
  message: null,
  checkedAt: "2026-12-30T05:13:33Z",
};

test("an earlier failed request does not override a verified manual upgrade", () => {
  assert.deepEqual(updateSummary(status, []), {
    type: "success",
    message: "已是最新版本",
  });
  assert.equal(
    updateSummary({ ...status, state: "running" }, []).message,
    "正在更新",
  );
  assert.equal(
    updateSummary({ ...status, latestDigest: null }, []).type,
    "info",
  );
});

test("only a failed update of the current candidate offers a retry", () => {
  const next = { ...status, updateAvailable: true, latestDigest: "candidate" };
  const record: SystemUpdateRecord = {
    requestId: "previous",
    action: "update",
    state: "failed",
    startedAt: "2026-08-19T09:11:28Z",
    finishedAt: "2026-08-19T09:11:41Z",
    durationSeconds: 13,
    phase: "download",
    digest: "candidate",
  };
  assert.equal(updateSummary(next, [record]).type, "error");
  assert.equal(updateSummary(next, []).message, "发现可用更新");
  assert.equal(
    updateSummary(next, [{ ...record, digest: "older" }]).type,
    "info",
  );
  assert.equal(
    updateSummary(next, [{ ...record, action: "rollback" }]).type,
    "info",
  );
  assert.equal(
    updateSummary(next, [{ ...record, requestId: "other" }]).type,
    "info",
  );
});
