import { useEffect, useMemo, useRef, useState } from "react";
import type { AnnouncementTimelineItem } from "@ai-canvas-cloud/contracts";
import {
  Bell,
  CheckCheck,
  ChevronUp,
  CircleAlert,
  LoaderCircle,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { fetchAnnouncements, markAnnouncementsRead } from "@/api/announcements";
import { useActivityPanel } from "@/hooks/useActivityPanel";
import { useNotificationStore } from "@/store/useNotificationStore";
import { themeClasses } from "@/styles/themeClasses";
import { ActivityPanel } from "./ActivityPanel";
import {
  buildInbox,
  mergeAnnouncements,
  type InboxItem,
  type InboxView,
} from "./notificationInbox";
import styles from "./ActivityPanel.module.css";

const categories = {
  broadcast: "公告",
  error: "错误",
  system: "系统提醒",
  notice: "平台通知",
  product_update: "产品更新",
  maintenance: "维护提醒",
};

const emptyStates = {
  all: "暂无通知",
  unread: "没有未读通知",
  timeline: "暂无平台动态",
};

function useAnnouncements() {
  const [items, setItems] = useState<AnnouncementTimelineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [readError, setReadError] = useState(false);
  const request = useRef(0);

  async function refresh() {
    const version = ++request.current;
    setLoading(true);
    setLoadError(false);
    try {
      const response = await fetchAnnouncements();
      if (version === request.current)
        setItems((current) => mergeAnnouncements(current, response.items));
    } catch {
      if (version === request.current) setLoadError(true);
    } finally {
      if (version === request.current) setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);

  async function read(ids: string[]) {
    if (!ids.length) return;
    setReadError(false);
    try {
      const { readAt } = await markAnnouncementsRead(ids);
      const readIds = new Set(ids);
      setItems((current) =>
        current.map((item) =>
          readIds.has(item.id) ? { ...item, readAt } : item,
        ),
      );
    } catch {
      setReadError(true);
    }
  }

  return { items, loading, loadError, readError, refresh, read };
}

const exactTime = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const shortDate = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
});

function NotificationTime({ date, now }: { date: string; now?: number }) {
  const stamp = Date.parse(date);
  if (!Number.isFinite(stamp)) return null;
  const full = exactTime.format(stamp);
  if (now === undefined) return <time dateTime={date}>{full}</time>;
  const minutes = Math.floor((now - stamp) / 60000);
  const relative =
    minutes < 1
      ? "刚刚"
      : minutes < 60
        ? minutes + " 分钟前"
        : minutes < 1440
          ? Math.floor(minutes / 60) + " 小时前"
          : new Date(stamp).getFullYear() === new Date(now).getFullYear()
            ? shortDate.format(stamp)
            : full.split(" ")[0];
  return (
    <time dateTime={date} title={full}>
      {relative}
    </time>
  );
}

function itemKey(item: InboxItem) {
  return item.source + ":" + item.id;
}

function revealNotification(row: HTMLLIElement | null) {
  row?.scrollIntoView({ block: "nearest" });
}

function NotificationRow({
  item,
  now,
  expanded,
  onToggle,
}: {
  item: InboxItem;
  now: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const unread = item.readAt === null;
  const message = item.message?.trim();
  const remove = useNotificationStore((state) => state.remove);
  return (
    <li
      ref={expanded ? revealNotification : undefined}
      data-kind={item.kind}
      data-unread={unread}
      className={styles.notification}
    >
      <button
        type="button"
        className={styles.row}
        aria-expanded={expanded}
        onClick={onToggle}
      >
        {unread && <span className="sr-only">未读</span>}
        <span className={styles.rowTitle}>{item.title}</span>
        {item.occurrences > 1 && <span>×{item.occurrences}</span>}
        {expanded ? (
          <ChevronUp size={14} aria-hidden />
        ) : (
          <NotificationTime date={item.createdAt} now={now} />
        )}
      </button>
      {expanded && (
        <div className={styles.notificationDetails}>
          {message && message !== item.title.trim() && <p>{message}</p>}
          <div className={styles.metadata}>
            {categories[item.kind]}
            <NotificationTime date={item.createdAt} />
            {item.source === "local" && (
              <button
                type="button"
                className={styles.action}
                data-danger
                title="删除通知"
                aria-label={`删除通知：${item.title}`}
                onClick={() => remove(item.id)}
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

export function NotificationCenterButton({
  variant = "icon",
  onOpen,
}: {
  variant?: "icon" | "menu";
  onOpen?: () => void;
}) {
  const { rootRef, panelRef, open, toggle, close } = useActivityPanel();
  const local = useNotificationStore((state) => state.items);
  const markRead = useNotificationStore((state) => state.markRead);
  const markAllRead = useNotificationStore((state) => state.markAllRead);
  const cloud = useAnnouncements();
  const [view, setView] = useState<InboxView>("all");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [open]);
  const inbox = useMemo(
    () => buildInbox(local, cloud.items),
    [local, cloud.items],
  );
  const count = inbox.unread.length;
  // A read receipt must not close the message being read in the unread tab.
  const visible =
    view === "unread" && expandedKey
      ? inbox.all.filter(
          (item) => item.readAt === null || itemKey(item) === expandedKey,
        )
      : inbox[view];

  // Removing a focused row otherwise sends keyboard shortcuts to the canvas.
  useEffect(() => {
    if (open && document.activeElement === document.body) {
      panelRef.current
        ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        ?.focus();
    }
  }, [open, panelRef, visible.length]);

  function toggleItem(item: InboxItem) {
    const key = itemKey(item);
    const expanding = expandedKey !== key;
    setExpandedKey(expanding ? key : null);
    if (expanding && item.readAt === null) {
      if (item.source === "local") markRead(item.id);
      else void cloud.read([item.id]);
    }
  }

  function markEverythingRead() {
    if (view === "unread") setExpandedKey(null);
    markAllRead();
    void cloud.read(
      inbox.unread
        .filter((item) => item.source === "platform")
        .map((item) => item.id),
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={count ? `通知，${count} 条未读` : "通知"}
        data-tooltip={open ? undefined : "通知中心"}
        data-tooltip-placement="bottom"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? "notification-center-panel" : undefined}
        data-testid="notification-center-button"
        role={variant === "menu" ? "menuitem" : undefined}
        onClick={() => {
          if (!open) {
            setView("all");
            setExpandedKey(null);
            if (!cloud.loading) void cloud.refresh();
            onOpen?.();
          }
          toggle();
        }}
        className={
          variant === "menu"
            ? "relative flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-xs text-[var(--text-secondary)] hover:bg-[var(--control-bg-hover)]"
            : `${themeClasses.iconButton} relative h-8 w-8 rounded-md ${open ? themeClasses.iconButtonActive : ""}`
        }
      >
        <Bell className="h-3.5 w-3.5" />
        {variant === "menu" && (
          <span>通知{count ? ` · ${count} 条未读` : ""}</span>
        )}
        {count > 0 && (
          <span
            className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-red-500 ring-2 ring-[var(--floating-panel-bg)]"
            aria-hidden
          />
        )}
      </button>
      {open && (
        <ActivityPanel<InboxView>
          id="notification-center-panel"
          title="通知中心"
          panelRef={panelRef}
          onClose={close}
          actions={
            <>
              <button
                type="button"
                className={styles.action}
                disabled={!count}
                onClick={markEverythingRead}
                aria-label="全部已读"
                title="将所有通知标为已读"
              >
                <CheckCheck size={15} />
              </button>
              <button
                type="button"
                title="刷新通知"
                aria-label="刷新通知"
                disabled={cloud.loading}
                className={styles.action}
                onClick={() => void cloud.refresh()}
              >
                <RefreshCw
                  size={14}
                  className={cloud.loading ? "motion-safe:animate-spin" : ""}
                />
              </button>
            </>
          }
          tabs={[
            { value: "all", label: "全部" },
            { value: "unread", label: "未读", count },
            { value: "timeline", label: "平台动态" },
          ]}
          selected={view}
          onSelect={(next) => {
            if (next !== view) setExpandedKey(null);
            setView(next);
          }}
        >
          {cloud.loadError && (
            <div role="alert" className={styles.warning}>
              <CircleAlert size={15} />
              平台动态同步失败
              <button type="button" onClick={() => void cloud.refresh()}>
                重试
              </button>
            </div>
          )}
          {cloud.readError && (
            <div role="alert" className={styles.warning}>
              未能同步已读状态，请重新标为已读。
            </div>
          )}
          {visible.length ? (
            <ul className={styles.inbox}>
              {visible.map((item) => (
                <NotificationRow
                  key={itemKey(item)}
                  item={item}
                  now={now}
                  expanded={expandedKey === itemKey(item)}
                  onToggle={() => toggleItem(item)}
                />
              ))}
            </ul>
          ) : cloud.loading ? (
            <div role="status" className={styles.empty}>
              <LoaderCircle size={18} className="motion-safe:animate-spin" />
              正在同步通知…
            </div>
          ) : (
            !cloud.loadError && (
              <div role="status" className={styles.empty}>
                {emptyStates[view]}
              </div>
            )
          )}
        </ActivityPanel>
      )}
    </div>
  );
}
