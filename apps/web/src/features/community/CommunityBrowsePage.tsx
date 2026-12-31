import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Hash,
  LoaderCircle,
  Search,
  X,
} from "lucide-react";
import type { CommunityPublicPostSummary } from "@ai-canvas-cloud/contracts";
import { CloudApiError } from "@/api/cloudApiClient";
import { useMasonryGrid } from "@/features/home/useMasonryGrid";
import home from "@/features/home/HomePage.module.css";
import { fetchCommunityPosts } from "./api";
import { CommunityCard, CommunityDialog } from "./CommunityPost";
import { CommunitySkeleton } from "./CommunitySkeleton";
import s from "./CommunityBrowsePage.module.css";

const empty = { q: "", tag: "" };
type Page = typeof empty & { cursor?: string | null };

export function CommunityBrowsePage({ goHome }: { goHome: () => void }) {
  const [draft, setDraft] = useState(empty);
  const [page, setPage] = useState<Page>(empty);
  const [items, setItems] = useState<CommunityPublicPostSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(() =>
    new URLSearchParams(location.search).get("postId"),
  );
  const grid = useMasonryGrid(items);

  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.has("postId")) {
      url.searchParams.delete("postId");
      history.replaceState(history.state, "", url);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void fetchCommunityPosts(page, signal)
      .then((response) => {
        if (signal.aborted) return;
        setItems((current) => {
          const posts = page.cursor
            ? [...current, ...response.items]
            : response.items;
          return [...new Map(posts.map((post) => [post.id, post])).values()];
        });
        setNextCursor(response.nextCursor);
      })
      .catch((caught) => {
        if (!signal.aborted)
          setError(
            caught instanceof CloudApiError
              ? caught.message
              : "社区内容加载失败",
          );
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page]);

  function load(request: Page) {
    setLoading(true);
    setError(null);
    if (!request.cursor) {
      setItems([]);
      setNextCursor(null);
    }
    setPage({ ...request });
  }

  function filter({ q, tag }: typeof empty) {
    const fields = { q: q.trim(), tag: tag.trim() };
    setDraft(fields);
    load(fields);
    window.scrollTo(0, 0);
  }

  const index = items.findIndex((item) => item.id === selected);

  return (
    <>
      <div className={s.toolbar}>
        <button className={home.back} onClick={goHome} aria-label="返回首页">
          <ArrowLeft />
          <span>返回首页</span>
        </button>
        <h1>社区灵感</h1>
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            filter(draft);
          }}
        >
          <label>
            <Search />
            <input
              aria-label="搜索标题"
              placeholder="搜索标题"
              value={draft.q}
              onChange={(event) =>
                setDraft({ ...draft, q: event.target.value })
              }
            />
          </label>
          <label>
            <Hash />
            <input
              aria-label="筛选标签"
              placeholder="筛选标签"
              value={draft.tag}
              onChange={(event) =>
                setDraft({ ...draft, tag: event.target.value })
              }
            />
          </label>
          {(draft.q || draft.tag || page.q || page.tag) && (
            <button
              type="button"
              aria-label="清空筛选"
              title="清空筛选"
              onClick={() => filter(empty)}
            >
              <X />
            </button>
          )}
          <button type="submit" aria-label="筛选" title="筛选">
            <ArrowRight />
          </button>
        </form>
      </div>
      {loading && !items.length && <CommunitySkeleton />}
      <div className={home.masonry} ref={grid} aria-busy={loading}>
        {items.map((item, i) => (
          <CommunityCard
            key={item.id}
            item={item}
            lazy={i >= 8}
            open={() => setSelected(item.id)}
            filterTag={(tag) => filter({ q: page.q, tag })}
          />
        ))}
      </div>
      <div className={home.status} aria-live="polite">
        {error ? (
          <>
            <span role="alert">{error}</span>
            <button onClick={() => load(page)}>重试</button>
          </>
        ) : loading ? (
          items.length > 0 && (
            <>
              <LoaderCircle className={home.spin} />
              加载中…
            </>
          )
        ) : !items.length ? (
          page.q || page.tag ? (
            "没有找到匹配的作品"
          ) : (
            "暂无公开作品"
          )
        ) : nextCursor ? (
          <button onClick={() => load({ ...page, cursor: nextCursor })}>
            加载更多
          </button>
        ) : null}
      </div>
      {selected && (
        <CommunityDialog
          id={selected}
          preview={items[index]}
          close={() => setSelected(null)}
          previous={
            index > 0 ? () => setSelected(items[index - 1].id) : undefined
          }
          next={
            index >= 0 && index < items.length - 1
              ? () => setSelected(items[index + 1].id)
              : undefined
          }
        />
      )}
    </>
  );
}
