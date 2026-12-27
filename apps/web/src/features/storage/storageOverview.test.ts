import assert from "node:assert/strict";
import test from "node:test";
import {
  rankStorageProjects,
  formatStorageBytes,
  getStorageUsagePercentage,
} from "./storageOverview.ts";

test("formats storage sizes with compact binary units", () => {
  assert.equal(formatStorageBytes(0), "0 B");
  assert.equal(formatStorageBytes(1536), "1.5 KB");
  assert.equal(formatStorageBytes(1024 * 1024 * 394.2), "394.2 MB");
  assert.equal(formatStorageBytes(10 * 1024 * 1024 * 1024), "10 GB");
});

test("storage percentage is stable for empty and over-quota workspaces", () => {
  assert.equal(getStorageUsagePercentage(0, 100), 0);
  assert.equal(getStorageUsagePercentage(25, 100), 25);
  assert.equal(getStorageUsagePercentage(101, 100), 100);
});

test("storage search keeps the overall ranking, stable ties and original order", () => {
  const projects = [
    { name: "Test A", storageBytes: 0 },
    { name: "B", storageBytes: 100 },
    { name: "test C", storageBytes: 100 },
  ];
  assert.deepEqual(
    rankStorageProjects(projects, " TEST ").map(({ project, rank }) => [
      project.name,
      rank,
    ]),
    [
      ["test C", 2],
      ["Test A", 3],
    ],
  );
  assert.equal(projects[0].name, "Test A");
  assert.deepEqual(rankStorageProjects(projects, "missing"), []);
});
