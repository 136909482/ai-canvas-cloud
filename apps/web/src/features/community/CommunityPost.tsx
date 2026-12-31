import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Expand, ImageOff, X } from "lucide-react";
import type { CommunityPublicPostSummary as Post } from "@ai-canvas-cloud/contracts";
import { CloudApiError } from "@/api/cloudApiClient";
import { fetchCommunityPost } from "./api";
import s from "./CommunityBrowsePage.module.css";

const date = new Intl.DateTimeFormat("zh-CN");

function Author({ item }: { item: Post }) {
  return (
    <span className={s.author}>
      <span>{item.publicNickname}</span>
      <time dateTime={item.publishedAt}>
        {date.format(new Date(item.publishedAt))}
      </time>
    </span>
  );
}

function MissingImage() {
  return (
    <span className={s.missing}>
      <ImageOff />
      图片暂不可用
    </span>
  );
}

export function CommunityCard({
  item,
  lazy,
  open,
  filterTag,
}: {
  item: Post;
  lazy: boolean;
  open: () => void;
  filterTag: (tag: string) => void;
}) {
  const [failed, setFailed] = useState<string>();
  const [long, setLong] = useState(false);
  return (
    <article className={s.card}>
      <button
        className={s.open}
        aria-label={item.title}
        aria-haspopup="dialog"
        onClick={open}
      >
        <span className={s.cover}>
          {item.imageUrl && failed !== item.imageUrl ? (
            <img
              src={item.imageUrl}
              alt=""
              loading={lazy ? "lazy" : "eager"}
              onLoad={({ currentTarget: image }) =>
                setLong(image.naturalHeight > image.naturalWidth * 1.8)
              }
              onError={() => setFailed(item.imageUrl)}
            />
          ) : (
            <MissingImage />
          )}
          {long && <span className={s.long}>长图</span>}
          <span className={s.expand}>
            <Expand />
          </span>
        </span>
        <strong title={item.title}>{item.title}</strong>
      </button>
      <Author item={item} />
      {item.tags.length > 0 && (
        <div className={s.tags}>
          {item.tags.map((tag) => (
            <button key={tag} onClick={() => filterTag(tag)}>
              #{tag}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}

function PostPreview({ id, preview }: { id: string; preview?: Post }) {
  const [detail, setDetail] = useState<Post>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [zoom, setZoom] = useState<"width" | "larger">();
  const image = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void fetchCommunityPost(id, signal)
      .then(({ post }) => {
        if (!signal.aborted) setDetail(post);
      })
      .catch((caught) => {
        if (!signal.aborted)
          setError(
            caught instanceof CloudApiError
              ? caught.message
              : "作品详情加载失败",
          );
      });
    return () => controller.abort();
  }, [id, attempt]);

  const item = detail ?? preview;
  // Keep the visible image stable when the detail endpoint renews its signed URL.
  const src = [preview?.imageUrl, detail?.imageUrl].find(
    (url) => url && !failed.includes(url),
  );
  if (error || !item)
    return (
      <div className={s.message} id="community-detail-title">
        {error ? (
          <>
            <span role="alert">{error}</span>
            <button
              onClick={() => {
                setError(undefined);
                setAttempt(attempt + 1);
              }}
            >
              重试
            </button>
          </>
        ) : (
          "正在加载作品…"
        )}
      </div>
    );

  return (
    <>
      <div className={s.stage}>
        {src ? (
          <button
            aria-label={zoom ? "缩小图片" : "放大图片"}
            aria-pressed={!!zoom}
            data-zoom={zoom}
            onClick={(event) => {
              const fits =
                image.current!.clientWidth < event.currentTarget.clientWidth;
              setZoom(zoom ? undefined : fits ? "width" : "larger");
            }}
          >
            <img
              ref={image}
              src={src}
              alt={item.title}
              onError={() => setFailed((urls) => [...urls, src])}
            />
          </button>
        ) : (
          <MissingImage />
        )}
      </div>
      <div className={s.caption}>
        <h2 id="community-detail-title">{item.title}</h2>
        <Author item={item} />
        {item.tags.length > 0 && (
          <p>{item.tags.map((tag) => "#" + tag).join("　")}</p>
        )}
      </div>
    </>
  );
}

export function CommunityDialog({
  id,
  preview,
  close,
  previous,
  next,
}: {
  id: string;
  preview?: Post;
  close: () => void;
  previous?: () => void;
  next?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    // A focused arrow can become disabled at the end of the list.
    function navigate(event: KeyboardEvent) {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        if (event.key === "ArrowLeft") previous?.();
        else next?.();
      }
    }
    document.addEventListener("keydown", navigate);
    return () => document.removeEventListener("keydown", navigate);
  }, [previous, next]);
  return (
    <dialog
      ref={ref}
      className={s.viewer}
      aria-labelledby="community-detail-title"
      onCancel={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className={s.frame}>
        <button className={s.close} aria-label="关闭" onClick={close}>
          <X />
        </button>
        <PostPreview key={id} id={id} preview={preview} />
        {(previous || next) && (
          <div className={s.controls}>
            <button aria-label="上一张" onClick={previous} disabled={!previous}>
              <ChevronLeft />
            </button>
            <button aria-label="下一张" onClick={next} disabled={!next}>
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}
