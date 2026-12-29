import { useEffect, useState } from "react";
import { Plus, ArrowUpRight, LoaderCircle } from "lucide-react";
import type { ProjectSummary } from "@ai-canvas-cloud/contracts";
import { canvasHref, fetchHomeProjects } from "./homeActions";
import s from "./HomePage.module.css";

const date = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "short",
  day: "numeric",
});
function color(id: string) {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  return hash;
}

export function HomeProjects({
  full,
  create,
  busy,
}: {
  full: boolean;
  create: () => void;
  busy: boolean;
}) {
  const [items, setItems] = useState<ProjectSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void fetchHomeProjects(full ? 24 : 4, cursor, signal)
      .then((response) => {
        if (signal.aborted) return;
        setItems((old) => [
          ...new Map(
            [...old, ...response.projects]
              .filter((item) => !item.archivedAt)
              .map((item) => [item.id, item]),
          ).values(),
        ]);
        setNext(response.nextCursor);
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [full, cursor, attempt]);
  return (
    <>
      <div className={s.grid}>
        {items.map((item) => (
          <a key={item.id} className={s.project} href={canvasHref(item.id)}>
            <div
              style={{
                background: `radial-gradient(ellipse at 83% 4%, hsl(${color(item.id) + 45} 84% 80%),transparent 68%),linear-gradient(130deg,hsl(${color(item.id)} 48% 28%),hsl(${color(item.id) + 10} 60% 62%))`,
              }}
            >
              <i />
              <ArrowUpRight />
            </div>
            <strong title={item.name}>{item.name}</strong>
            <small>
              {date.format(new Date(item.updatedAt))} 更新 · {item.nodeCount}{" "}
              个节点
            </small>
          </a>
        ))}
      </div>
      <div className={s.status} role="status">
        {loading ? (
          <>
            <LoaderCircle className={s.spin} />
            正在加载项目…
          </>
        ) : failed ? (
          <>
            未能加载项目
            <button
              onClick={() => {
                setFailed(false);
                setLoading(true);
                retry(attempt + 1);
              }}
            >
              重试
            </button>
          </>
        ) : items.length === 0 ? (
          <>
            还没有项目
            <button disabled={busy} onClick={create}>
              <Plus />
              新建画布
            </button>
          </>
        ) : full && next ? (
          <button
            onClick={() => {
              setLoading(true);
              setCursor(next);
            }}
          >
            加载更多
          </button>
        ) : null}
      </div>
    </>
  );
}
