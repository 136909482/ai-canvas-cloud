import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Trash2, X } from "lucide-react";
import type {
  AuthSessionResponse,
  ProjectSummary,
} from "@ai-canvas-cloud/contracts";
import { deleteHomeProjects } from "./homeActions";
import s from "./HomePage.module.css";

export function ProjectSelectionBar({
  count,
  all,
  more,
  loading,
  toggleAll,
  remove,
  exit,
}: {
  count: number;
  all: boolean;
  more: boolean;
  loading: boolean;
  toggleAll: () => void;
  remove: () => void;
  exit: () => void;
}) {
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && !document.querySelector("dialog[open]"))
        exit();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [exit]);

  return (
    <div className={s.selectionBar} role="group" aria-label="管理项目">
      <button onClick={toggleAll}>
        {all ? "取消全选" : more ? "全选已加载" : "全选"}
      </button>
      <span aria-live="polite">已选 {count} 项</span>
      <button
        className={s.removeSelected}
        disabled={!count || loading}
        onClick={remove}
      >
        <Trash2 aria-hidden="true" />
        删除所选
      </button>
      <button onClick={exit} aria-label="退出多选">
        <X aria-hidden="true" />
        <span>退出多选</span>
      </button>
    </div>
  );
}

const updated = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "short",
  timeStyle: "short",
});

export function DeleteProjectsDialog({
  session,
  projects,
  cancel,
  finish,
}: {
  session: AuthSessionResponse;
  projects: ProjectSummary[];
  cancel: () => void;
  finish: (result: Awaited<ReturnType<typeof deleteHomeProjects>>) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const busy = progress !== null;
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => {
      pending.current?.abort();
      element.close();
    };
  }, []);

  async function confirm() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setProgress(0);
    const result = await deleteHomeProjects(
      session,
      projects.map((item) => item.id),
      controller.signal,
      setProgress,
    );
    if (!controller.signal.aborted) finish(result);
  }

  return (
    <dialog
      className={s.deleteDialog}
      ref={dialog}
      aria-labelledby="delete-project-title"
      aria-describedby="delete-project-detail"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) cancel();
      }}
    >
      <h2 id="delete-project-title">
        {projects.length === 1
          ? "删除项目？"
          : `删除 ${projects.length} 个项目？`}
      </h2>
      <p id="delete-project-detail">删除后无法恢复。共用素材会保留。</p>
      <ul>
        {projects.map((item) => (
          <li key={item.id}>
            <strong>{item.name}</strong>
            <small>
              {updated.format(new Date(item.updatedAt))} 更新 · {item.nodeCount}{" "}
              个节点
            </small>
          </li>
        ))}
      </ul>
      <div>
        <button disabled={busy} onClick={cancel}>
          取消
        </button>
        <button className={s.confirmDelete} disabled={busy} onClick={confirm}>
          {busy ? (
            <>
              <LoaderCircle className={s.spin} />
              正在删除 {progress}/{projects.length}
            </>
          ) : (
            "确认删除"
          )}
        </button>
      </div>
    </dialog>
  );
}
