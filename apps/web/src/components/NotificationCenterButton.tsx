import { useEffect, useMemo, useRef, useState } from "react";
import type { AnnouncementTimelineItem } from "@ai-canvas-cloud/contracts";
import {
  Bell,
  BellRing,
  CheckCheck,
  CircleAlert,
  Inbox,
  LoaderCircle,
  Megaphone,
  RefreshCw,
  Sparkles,
  Trash2,
  TriangleAlert,
  Wrench,
} from "lucide-react";
import { fetchAnnouncements, markAnnouncementsRead } from "@/api/announcements";
import { useActivityPanel } from "@/hooks/useActivityPanel";
import { useNotificationStore } from "@/store/useNotificationStore";
import { themeClasses } from "@/styles/themeClasses";
import { ActivityEmpty, ActivityPanel } from "./ActivityPanel";
import {
  buildInbox,
  mergeAnnouncements,
  type InboxItem,
  type InboxView,
} from "./notificationInbox";
import styles from "./ActivityPanel.module.css";

const categories = {
  broadcast: { label: "公告", icon: Megaphone },
  error: { label: "错误", icon: CircleAlert },
  system: { label: "系统提醒", icon: TriangleAlert },
  notice: { label: "平台通知", icon: BellRing },
  product_update: { label: "产品更新", icon: Sparkles },
  maintenance: { label: "维护提醒", icon: Wrench },
};

const emptyStates = {
  all: {
    icon: Inbox,
    title: "暂无通知",
    description: "任务提醒、系统消息和平台动态会显示在这里。",
  },
  unread: {
    icon: CheckCheck,
    title: "没有未读通知",
    description: "所有通知都已读，可在「全部」中回看。",
  },
  timeline: {
    icon: Megaphone,
    title: "暂无平台动态",
    description: "产品更新、平台通知和维护提醒会显示在这里。",
  },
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

function NotificationTime({ date, now }: { date: string; now: number }) {
  const stamp = Date.parse(date);
  if (!Number.isFinite(stamp)) return null;
  const minutes = Math.floor((now - stamp) / 60000);
  const full = exactTime.format(stamp);
  const relative =
    minutes < 1
      ? "刚刚"
      : minutes < 60
        ? minutes + " 分钟前"
        : minutes < 1440
          ? Math.floor(minutes / 60) + " 小时前"
          : full.split(" ")[0];
  return (
    <time dateTime={date} title={full}>
      {relative}
    </time>
  );
}

function NotificationRow({
  item,
  now,
  unreadOnly,
  onRead,
}: {
  item: InboxItem;
  now: number;
  unreadOnly: boolean;
  onRead: () => void;
}) {
  const { icon: Icon, label } = categories[item.kind];
  const unread = item.readAt === null;
  const [expanded, setExpanded] = useState(false);
  const long =
    !unreadOnly &&
    item.message &&
    (item.message.length > 72 || item.message.split("\n").length > 2);
  const remove = useNotificationStore((state) => state.remove);
  const content = (
    <>
      <span className={styles.symbol} aria-hidden>
        <Icon size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={styles.line}>
          <strong>
            {item.title}
            {unread && <span className={styles.dot} aria-label="未读" />}
          </strong>
          <NotificationTime date={item.createdAt} now={now} />
        </span>
        {item.message && (
          <span className={styles.message}>
            <span className={long && !expanded ? "line-clamp-2" : ""}>
              {item.message}
            </span>
            {long && (
              <span className={styles.more}>
                {expanded ? "收起" : "展开全文"}
              </span>
            )}
          </span>
        )}
        <span className={styles.category}>
          {label}
          {item.occurrences > 1 && ` · 共 ${item.occurrences} 次`}
        </span>
      </span>
    </>
  );
  return (
    <li
      data-kind={item.kind}
      data-unread={unread}
      className={styles.notification}
    >
      {unread || long ? (
        <button
          type="button"
          className={styles.row}
          aria-expanded={long ? expanded : undefined}
          onClick={() => {
            if (long) setExpanded(!expanded);
            if (unread) onRead();
          }}
        >
          {content}
        </button>
      ) : (
        <div className={styles.row}>{content}</div>
      )}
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
  const visible = inbox[view];

  function markEverythingRead() {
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
          icon={Bell}
          panelRef={panelRef}
          onClose={close}
          actions={
            <>
              <button
                type="button"
                className={styles.action}
                disabled={!count}
                onClick={markEverythingRead}
                title="将所有通知标为已读"
              >
                <CheckCheck size={15} />
                全部已读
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
          onSelect={setView}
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
            <ul className={view === "timeline" ? styles.timeline : undefined}>
              {visible.map((item) => (
                <NotificationRow
                  key={item.source + item.id}
                  item={item}
                  now={now}
                  unreadOnly={view === "unread"}
                  onRead={() =>
                    item.source === "local"
                      ? markRead(item.id)
                      : void cloud.read([item.id])
                  }
                />
              ))}
            </ul>
          ) : cloud.loading ? (
            <div role="status" className={styles.empty}>
              <LoaderCircle size={18} className="motion-safe:animate-spin" />
              正在同步通知…
            </div>
          ) : (
            !cloud.loadError && <ActivityEmpty {...emptyStates[view]} />
          )}
        </ActivityPanel>
      )}
    </div>
  );
}
