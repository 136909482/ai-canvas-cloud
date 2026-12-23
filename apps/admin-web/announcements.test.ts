import assert from "node:assert/strict";
import test from "node:test";
import type { AdminAnnouncement } from "@ai-canvas-cloud/contracts";
import { filterAnnouncements } from "./src/announcementModel";

const draft: AdminAnnouncement = {
  id: "draft",
  category: "notice",
  status: "draft",
  title: "新功能",
  content: "更新 API",
  createdAt: "2026-01-01",
  updatedAt: "2026-01-04",
  publishedAt: null,
  archivedAt: null,
};
const published: AdminAnnouncement = {
  ...draft,
  id: "published",
  category: "maintenance",
  status: "published",
  title: "API 维护",
  content: "停机",
  publishedAt: "2026-01-03",
};
const archived: AdminAnnouncement = {
  ...published,
  id: "archived",
  status: "archived",
  publishedAt: "2026-01-02",
  archivedAt: "2026-01-05",
};
test("announcement search combines status, category and title or content", () => {
  const items = [published, archived, draft];
  assert.deepEqual(filterAnnouncements(items, { keyword: " api " }), [
    draft,
    published,
    archived,
  ]);
  assert.deepEqual(
    filterAnnouncements(items, {
      status: "published",
      category: "maintenance",
      keyword: "api",
    }),
    [published],
  );
  assert.deepEqual(
    filterAnnouncements(items, { status: "archived", category: "notice" }),
    [],
  );
  assert.deepEqual(
    filterAnnouncements(items, { status: "draft", keyword: "新功能" }),
    [draft],
  );
  assert.deepEqual(items, [published, archived, draft]);
});
