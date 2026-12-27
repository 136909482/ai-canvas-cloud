import assert from "node:assert/strict";
import test from "node:test";
import { filterTaskRecords } from "./taskRecordFilters.ts";

test("task filters combine across loaded pages and reset without changing the source", () => {
  const first = [
    { category: "text", status: "succeeded" },
    { category: "image", status: "canceled" },
  ] as const;
  const second = [
    { category: "image", status: "failed" },
    { category: "video", status: "failed" },
  ] as const;
  const all = [...first, ...second];
  assert.deepEqual(filterTaskRecords(first, "image", "failed"), []);
  assert.deepEqual(filterTaskRecords(all, "image", "failed"), [second[0]]);
  assert.deepEqual(filterTaskRecords(all, "all", "failed"), second);
  assert.deepEqual(filterTaskRecords(all, "image", "all"), [
    first[1],
    second[0],
  ]);
  assert.deepEqual(filterTaskRecords(all, "all", "all"), all);
});

test("task search matches only the summary title, across types and case", () => {
  const tasks = [
    { category: "image", status: "failed", title: "AI 海报" },
    { category: "text", status: "succeeded", title: "分镜", prompt: "ai" },
  ] as const;
  assert.deepEqual(filterTaskRecords(tasks, "all", "all", " ai "), [tasks[0]]);
  assert.deepEqual(filterTaskRecords(tasks, "image", "failed", "海报"), [
    tasks[0],
  ]);
  assert.deepEqual(filterTaskRecords(tasks, "all", "succeeded", "AI"), []);
});
