import assert from "node:assert/strict";
import test from "node:test";
import type { AnnouncementTimelineItem } from "@ai-canvas-cloud/contracts";
import type { AppNotification } from "@/store/useNotificationStore";
import { buildInbox, mergeAnnouncements } from "./notificationInbox.ts";

const announcement: AnnouncementTimelineItem = {
  id: "same-id",
  category: "product_update",
  title: "产品更新",
  content: "发布新功能",
  publishedAt: "2026-01-02T00:00:00Z",
  readAt: null,
};
const local: AppNotification = {
  id: "same-id",
  kind: "error",
  level: "error",
  title: "任务保存失败",
  occurrences: 3,
  createdAt: "2026-01-03T00:00:00Z",
  readAt: null,
};

test("the inbox sorts repeated alerts by their latest occurrence and keeps both sources distinct", () => {
  const messages = [
    {
      ...local,
      id: "older",
      createdAt: "2026-01-01T00:00:00Z",
      readAt: local.createdAt,
    },
    local,
  ];
  const inbox = buildInbox(messages, [announcement]);
  assert.deepEqual(
    inbox.all.map((item) => item.source),
    ["local", "platform", "local"],
  );
  assert.equal(inbox.unread.length, 2);
  assert.equal(inbox.unread[0].occurrences, 3);
  assert.equal(inbox.timeline.length, 1);
  assert.equal(inbox.timeline[0].message, announcement.content);
  assert.equal(messages[0].id, "older");
});

test("an announcement alone is visible in both the default and unread views", () => {
  const inbox = buildInbox([], [announcement]);
  assert.deepEqual(inbox.all, inbox.unread);
  assert.equal(inbox.all[0].title, announcement.title);
});

test("refresh keeps newer receipts, imports other device reads and drops withdrawn announcements", () => {
  const readAt = "2026-01-04T00:00:00Z";
  const items = mergeAnnouncements(
    [
      { ...announcement, readAt },
      { ...announcement, id: "old" },
    ],
    [
      announcement,
      { ...announcement, id: "remote", readAt },
      { ...announcement, id: "new" },
    ],
  );
  assert.deepEqual(
    items.map(({ id, readAt }) => [id, readAt]),
    [
      [announcement.id, readAt],
      ["remote", readAt],
      ["new", null],
    ],
  );
  assert.equal(announcement.readAt, null);
});
