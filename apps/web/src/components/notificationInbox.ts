import type {
  AnnouncementCategory,
  AnnouncementTimelineItem,
} from "@ai-canvas-cloud/contracts";
import type {
  AppNotification,
  NotificationKind,
} from "@/store/useNotificationStore";

export type InboxView = "all" | "unread" | "timeline";
export type InboxItem = {
  id: string;
  source: "local" | "platform";
  kind: NotificationKind | AnnouncementCategory;
  title: string;
  message?: string;
  createdAt: string;
  readAt: string | null;
  occurrences: number;
};

export function buildInbox(
  local: AppNotification[],
  announcements: AnnouncementTimelineItem[],
) {
  const items: InboxItem[] = [
    ...local.map((item) => ({ ...item, source: "local" as const })),
    ...announcements.map((item) => ({
      id: item.id,
      source: "platform" as const,
      kind: item.category,
      title: item.title,
      message: item.content,
      createdAt: item.publishedAt,
      readAt: item.readAt,
      occurrences: 1,
    })),
  ];
  items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const unread = items.filter((item) => item.readAt === null);
  const timeline = items.filter((item) => item.source === "platform");
  return { all: items, unread, timeline };
}

// A refresh started before a read receipt was saved may finish after it.
export function mergeAnnouncements(
  current: AnnouncementTimelineItem[],
  incoming: AnnouncementTimelineItem[],
) {
  const read = new Map(
    current.filter((item) => item.readAt).map((item) => [item.id, item.readAt]),
  );
  return incoming.map((item) => ({
    ...item,
    readAt: item.readAt ?? read.get(item.id) ?? null,
  }));
}
