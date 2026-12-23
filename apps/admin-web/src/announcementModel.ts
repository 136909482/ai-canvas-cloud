import type { AdminAnnouncement } from "@ai-canvas-cloud/contracts";

export type AnnouncementFilters = {
  keyword?: string;
  category?: AdminAnnouncement["category"];
  status?: AdminAnnouncement["status"];
};

export function filterAnnouncements(
  items: AdminAnnouncement[],
  filters: AnnouncementFilters,
) {
  const keyword = filters.keyword?.trim().toLowerCase();
  return items
    .filter(
      (item) =>
        (!filters.category || item.category === filters.category) &&
        (!filters.status || item.status === filters.status) &&
        (!keyword ||
          item.title.toLowerCase().includes(keyword) ||
          item.content.toLowerCase().includes(keyword)),
    )
    .sort(
      (a, b) =>
        Date.parse(b.publishedAt ?? b.updatedAt) -
        Date.parse(a.publishedAt ?? a.updatedAt),
    );
}
