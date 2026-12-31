import { type ReactNode, useEffect, useState } from "react";
import {
  Plus,
  ArrowUpRight,
  LoaderCircle,
  ListChecks,
  Trash2,
  X,
} from "lucide-react";
import type {
  AssetUrlResponse,
  AuthSessionResponse,
  ProjectSummary,
} from "@ai-canvas-cloud/contracts";
import { requestCloudJson } from "@/api/cloudApiClient";
import { createCloudAssetUrlCache } from "@/platform/cloud/cloudAssetUrlCache";
import { canvasHref, fetchHomeProjects } from "./homeActions";
import { ProjectMiniature } from "./ProjectMiniature";
import { DeleteProjectsDialog, ProjectSelectionBar } from "./ProjectManagement";
import s from "./HomePage.module.css";

const date = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "short",
  day: "numeric",
});
const shortDate = new Intl.DateTimeFormat("zh-CN");

function UpdatedAt({ value }: { value: string }) {
  const updated = new Date(value);
  return (
    <time dateTime={value}>
      <span className={s.fullDate}>{date.format(updated)} 更新</span>
      <span className={s.shortDate}>{shortDate.format(updated)}</span>
    </time>
  );
}

export function HomeProjects({
  session,
  full,
  create,
  busy,
  renderLead,
}: {
  session: AuthSessionResponse;
  full: boolean;
  create: () => void;
  busy: boolean;
  renderLead: (management?: ReactNode) => ReactNode;
}) {
  const [items, setItems] = useState<ProjectSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const canManage =
    full && ["owner", "admin", "editor"].includes(session.workspace.role);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [targets, setTargets] = useState<ProjectSummary[]>([]);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(
    null,
  );
  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(null), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const [urls] = useState(() =>
    createCloudAssetUrlCache({
      loadAssetUrl: (id) =>
        requestCloudJson<AssetUrlResponse>(
          `/assets/${encodeURIComponent(id)}/url`,
        ),
    }),
  );
  useEffect(() => urls.clear, [urls]);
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

  function finishDeletion({
    deleted,
    reason,
  }: {
    deleted: Set<string>;
    reason: string;
  }) {
    const remaining = items.filter((item) => !deleted.has(item.id));
    const pending = targets.filter((item) => !deleted.has(item.id));
    setItems(remaining);
    setTargets([]);
    setSelected(
      selected && pending.length
        ? new Set(pending.map((item) => item.id))
        : null,
    );
    const success = deleted.size ? `已删除 ${deleted.size} 个项目` : "";
    setNotice({
      error: pending.length > 0,
      text: pending.length
        ? `${success ? success + "，" : ""}${pending.length} 个项目删除未完成。${reason}`
        : success,
    });
    if (!remaining.length && next) {
      setNext(null);
      setCursor(null);
      setFailed(false);
      setLoading(true);
      retry((value) => value + 1);
    }
  }

  const all = selected?.size === items.length;
  return (
    <>
      {selected ? (
        <ProjectSelectionBar
          count={selected.size}
          all={all}
          more={!!next}
          loading={loading}
          toggleAll={() =>
            setSelected(new Set(all ? [] : items.map((item) => item.id)))
          }
          remove={() =>
            setTargets(items.filter((item) => selected.has(item.id)))
          }
          exit={() => {
            setSelected(null);
            setNotice(null);
          }}
        />
      ) : (
        renderLead(
          canManage && items.length > 0 && (
            <button
              className={s.multiSelect}
              disabled={busy}
              onClick={() => {
                setNotice(null);
                setSelected(new Set());
              }}
            >
              <ListChecks aria-hidden="true" />
              多选
            </button>
          ),
        )
      )}
      {notice && (
        <div
          className={s.projectNotice}
          role={notice.error ? "alert" : "status"}
        >
          {notice.text}
          <button aria-label="关闭提示" onClick={() => setNotice(null)}>
            <X />
          </button>
        </div>
      )}
      <div className={s.grid}>
        {items.map((item) => {
          const content = (
            <>
              <div className={s.projectCover}>
                <ProjectMiniature nodes={item.previewNodes ?? []} urls={urls} />
                {!selected && (
                  <ArrowUpRight className={s.projectArrow} aria-hidden="true" />
                )}
              </div>
              <strong title={item.name}>{item.name}</strong>
              <small>
                <UpdatedAt value={item.updatedAt} /> · {item.nodeCount} 个节点
              </small>
            </>
          );
          if (selected)
            return (
              <label className={s.project} key={item.id}>
                <input
                  type="checkbox"
                  checked={selected.has(item.id)}
                  onChange={() => {
                    const ids = new Set(selected);
                    if (ids.has(item.id)) ids.delete(item.id);
                    else ids.add(item.id);
                    setSelected(ids);
                  }}
                />
                {content}
              </label>
            );
          return (
            <div className={s.projectItem} key={item.id}>
              <a className={s.project} href={canvasHref(item.id)}>
                {content}
              </a>
              {canManage && (
                <button
                  className={s.deleteProject}
                  title="删除项目"
                  aria-label={`删除项目「${item.name}」`}
                  disabled={busy || loading}
                  onClick={() => setTargets([item])}
                >
                  <Trash2 aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {targets.length > 0 && (
        <DeleteProjectsDialog
          session={session}
          projects={targets}
          cancel={() => setTargets([])}
          finish={finishDeletion}
        />
      )}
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
