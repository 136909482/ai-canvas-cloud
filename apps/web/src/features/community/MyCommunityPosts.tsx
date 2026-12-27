import {
  SettingsConfirm,
  SettingsSubdialog,
} from "@/components/toolbar/SettingsSubdialog";
import { SettingsEmpty } from "@/components/toolbar/SettingsLayout";
import { LibraryImage } from "@/features/assetLibrary/LibraryImage";
import { useCallback, useEffect, useState } from "react";
import { Eye, Images, Loader2, Pencil, RotateCcw, Undo2 } from "lucide-react";
import type { CommunityPostSummary } from "@ai-canvas-cloud/contracts";
import { CloudApiError } from "@/api/cloudApiClient";
import { fetchMyCommunityPosts, withdrawCommunityPost } from "./api";
import { EditCommunityPostDialog } from "./EditCommunityPostDialog";

const STATUS_META: Record<
  CommunityPostSummary["status"],
  { label: string; tone: string }
> = {
  pending_review: { label: "待审核", tone: "warn" },
  published: { label: "已发布", tone: "success" },
  rejected: { label: "已拒绝", tone: "error" },
  withdrawn: { label: "已撤回", tone: "neutral" },
  removed: { label: "已下架", tone: "neutral" },
};

function formatTime(value: string) {
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

export function MyCommunityPosts() {
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [filter, setFilter] = useState<CommunityPostSummary["status"] | "all">(
    "all",
  );
  const [preview, setPreview] = useState<CommunityPostSummary | null>(null);
  const [withdrawing, setWithdrawing] = useState<CommunityPostSummary | null>(
    null,
  );
  const [items, setItems] = useState<CommunityPostSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [editingPost, setEditingPost] = useState<CommunityPostSummary | null>(
    null,
  );

  const load = useCallback(async (cursor?: string) => {
    setLoading(true);
    setError(null);
    try {
      const page = await fetchMyCommunityPosts(cursor);
      setNextCursor(page.nextCursor);
      setItems((current) =>
        cursor
          ? [
              ...new Map(
                [...current, ...page.items].map((post) => [post.id, post]),
              ).values(),
            ]
          : page.items,
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "投稿记录读取失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => void load(), [load]);

  const withdraw = async (id: string) => {
    setWorkingId(id);
    setError(null);
    try {
      const response = await withdrawCommunityPost(id);
      setItems((current) =>
        current.map((item) => (item.id === id ? response.post : item)),
      );
    } catch (caught) {
      setError(
        caught instanceof CloudApiError
          ? caught.message
          : "投稿撤回失败，请稍后重试",
      );
    } finally {
      setWorkingId(null);
    }
  };

  const visible = items.filter(
    (item) => filter === "all" || item.status === filter,
  );
  return (
    <section aria-labelledby="my-community-posts-heading">
      <header className="mb-2 flex items-center justify-between gap-2">
        <h3 id="my-community-posts-heading" className="sc-section-title">
          我的社区投稿 · {visible.length}
        </h3>
        <div className="flex gap-2">
          <select
            className="sc-select"
            aria-label="投稿状态"
            value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}
          >
            <option value="all">全部状态</option>
            {Object.entries(STATUS_META).map(([id, { label }]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="sc-icon"
            aria-label="刷新投稿记录"
            title="刷新投稿记录"
            disabled={loading || !!workingId}
            onClick={() => void load()}
          >
            <RotateCcw size={15} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </header>
      {error && (
        <p className="sc-error" role="alert">
          {error}
        </p>
      )}
      {!visible.length && !error && (
        <SettingsEmpty>
          <Images size={22} className="mx-auto mb-3" />
          {loading
            ? "正在读取投稿记录"
            : items.length
              ? "已加载的记录中没有匹配的投稿"
              : "还没有投稿记录"}
        </SettingsEmpty>
      )}
      <div className="divide-y divide-[var(--border-subtle)]">
        {visible.map((item) => {
          const meta = STATUS_META[item.status];
          const active =
            item.status === "pending_review" || item.status === "published";
          return (
            <article key={item.id} className="sc-post">
              <button
                type="button"
                className="size-16 overflow-hidden rounded-lg"
                aria-label={`预览 ${item.title}`}
                onClick={() => setPreview(item)}
              >
                <LibraryImage
                  compact
                  item={{ assetId: item.assetId, name: item.title }}
                />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium" title={item.title}>
                    {item.title}
                  </span>
                  <span className="sc-tag" data-tone={meta.tone}>
                    {meta.label}
                  </span>
                </div>
                <div className="sc-hint">
                  <time dateTime={item.createdAt}>
                    {formatTime(item.createdAt)}
                  </time>
                </div>
                {item.tags.length > 0 && (
                  <p className="sc-hint truncate">
                    {item.tags.map((tag) => "#" + tag).join("  ")}
                  </p>
                )}
                {item.moderationReason && (
                  <p className="sc-error">{item.moderationReason}</p>
                )}
              </div>
              <div className="flex gap-1">
                {item.status === "published" && (
                  <a
                    href={`/community?postId=${encodeURIComponent(item.id)}`}
                    className="sc-icon"
                    aria-label="前往社区查看"
                    title="前往社区查看"
                  >
                    <Eye size={15} />
                  </a>
                )}
                {(active || item.status === "rejected") && (
                  <button
                    type="button"
                    className="sc-icon"
                    aria-label="编辑投稿"
                    title="编辑投稿"
                    disabled={loading || !!workingId}
                    onClick={() => setEditingPost(item)}
                  >
                    <Pencil size={15} />
                  </button>
                )}
                {active && (
                  <button
                    type="button"
                    className="sc-icon"
                    aria-label="撤回投稿"
                    title="撤回投稿"
                    disabled={loading || !!workingId}
                    onClick={() => setWithdrawing(item)}
                  >
                    {workingId === item.id ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <Undo2 size={15} />
                    )}
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {nextCursor && (
        <div className="flex justify-center py-3">
          <button
            type="button"
            className="sc-button"
            disabled={loading || !!workingId}
            onClick={() => void load(nextCursor)}
          >
            {loading ? "加载中…" : "加载更多"}
          </button>
        </div>
      )}
      {preview && (
        <SettingsSubdialog
          id="sc-post-preview"
          title="作品预览"
          description={preview.title}
          size="wide"
          onClose={() => setPreview(null)}
        >
          <div className="h-[min(50dvh,480px)] overflow-hidden rounded-lg">
            <LibraryImage
              original
              item={{ assetId: preview.assetId, name: preview.title }}
            />
          </div>
          <p className="sc-hint mt-3">
            {STATUS_META[preview.status].label} ·{" "}
            {formatTime(preview.createdAt)}
          </p>
          {!!preview.tags.length && (
            <p className="sc-hint">{preview.tags.join(" / ")}</p>
          )}
        </SettingsSubdialog>
      )}
      {withdrawing && (
        <SettingsConfirm
          title="撤回投稿"
          danger
          action="撤回"
          onClose={() => setWithdrawing(null)}
          onConfirm={() => {
            void withdraw(withdrawing.id);
            setWithdrawing(null);
          }}
        >
          确认撤回《{withdrawing.title}》？撤回后，社区将不再展示这张图片。
        </SettingsConfirm>
      )}
      {editingPost ? (
        <EditCommunityPostDialog
          post={editingPost}
          onClose={() => setEditingPost(null)}
          onUpdated={(updated) =>
            setItems((current) =>
              current.map((item) => (item.id === updated.id ? updated : item)),
            )
          }
        />
      ) : null}
    </section>
  );
}
