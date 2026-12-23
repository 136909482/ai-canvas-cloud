import assert from "node:assert/strict";
import test from "node:test";
import {
  formatDuration,
  generationQuality,
  generationTrend,
  quotaUsage,
  rateComparison,
} from "./src/dashboardModel";

const idle = {
  requests: 0,
  succeeded: 0,
  failed: 0,
  canceled: 0,
  results: 0,
  activeCreators: 0,
  successRate: 0,
  p95DurationMs: null,
};

test("daily totals include all request types independent of completion status", () => {
  const { rows, totals } = generationTrend([
    {
      date: "2026-12-31",
      text: 1,
      image: 2,
      video: 3,
      succeeded: 2,
      failed: 1,
      canceled: 1,
    },
    {
      date: "2027-01-01",
      text: 0,
      image: 1,
      video: 0,
      succeeded: 0,
      failed: 1,
      canceled: 0,
    },
  ]);
  assert.deepEqual(
    rows.map(({ label, total }) => [label, total]),
    [
      ["12/31", 6],
      ["01/01", 1],
    ],
  );
  assert.deepEqual(totals, { total: 7, text: 1, image: 3, video: 3 });
  assert.equal(generationTrend([]).totals.total, 0);
});

test("idle and canceled periods are different from measured zero success", () => {
  const canceled = { ...idle, requests: 2, canceled: 1 };
  const failed = { ...idle, requests: 1, failed: 1 };
  const successful = { ...idle, requests: 1, succeeded: 1, successRate: 100 };
  assert.deepEqual(generationQuality(canceled, failed), {
    inProgress: 1,
    rate: null,
    change: null,
  });
  assert.equal(generationQuality(successful, canceled).change, null);
  assert.deepEqual(generationQuality(failed, successful), {
    inProgress: 0,
    rate: 0,
    change: -100,
  });
  assert.equal(
    rateComparison(generationQuality(successful, failed).change),
    "+100 个百分点",
  );
  assert.equal(rateComparison(null), "暂无可比数据");
  assert.equal(rateComparison(-0.001), "持平");
});

test("duration and storage distinguish missing data from zero and preserve overage", () => {
  assert.equal(formatDuration(null), "—");
  assert.equal(formatDuration(0), "0 ms");
  assert.equal(formatDuration(1234), "1.2 秒");
  assert.equal(formatDuration(90000), "1.5 分钟");
  assert.equal(quotaUsage(100, 0), null);
  assert.equal(quotaUsage(0, 100), 0);
  assert.equal(quotaUsage(120, 100), 120);
});
