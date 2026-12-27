import { useEffect, useRef, useState } from "react";
import { ImageOff, LoaderCircle } from "lucide-react";
import type { AssetLibraryItem } from "@ai-canvas-cloud/contracts";
import { resolveLibraryImage } from "./runtime";

export function LibraryImage({
  item,
  original = false,
  compact = false,
}: {
  item: Pick<AssetLibraryItem, "assetId" | "name"> &
    Partial<Pick<AssetLibraryItem, "thumbnailAssetId">>;
  original?: boolean;
  compact?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(original);
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const id =
    original || attempt >= 2
      ? item.assetId
      : (item.thumbnailAssetId ?? item.assetId);
  useEffect(() => {
    if (visible) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px" },
    );
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, [visible]);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    setUrl("");
    setFailed(false);
    void resolveLibraryImage(id, attempt > 0)
      .then((value) => {
        if (active) setUrl(value);
      })
      .catch(() => {
        if (active) {
          if (id !== item.assetId) setAttempt(2);
          else setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [id, visible, attempt, item.assetId]);
  return (
    <div
      ref={ref}
      className="flex h-full w-full items-center justify-center overflow-hidden bg-[var(--control-bg)]"
    >
      {failed ? (
        <span className="flex flex-col items-center gap-1 p-2 text-xs text-[var(--text-muted)]">
          <ImageOff size={20} aria-label="图片加载失败" />
          {!compact && "图片加载失败"}
        </span>
      ) : url ? (
        <img
          src={url}
          alt={item.name}
          draggable={false}
          decoding="async"
          className={`h-full w-full ${original ? "object-contain" : "object-cover"}`}
          onError={() => {
            if (attempt < 3) setAttempt((value) => value + 1);
            else setFailed(true);
          }}
        />
      ) : (
        <LoaderCircle
          size={18}
          className="animate-spin text-[var(--text-muted)] motion-reduce:animate-none"
        />
      )}
    </div>
  );
}
