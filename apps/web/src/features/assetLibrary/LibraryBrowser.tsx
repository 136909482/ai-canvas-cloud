import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from "react";
import {
  ArrowLeft,
  Check,
  Download,
  Folder,
  FolderPlus,
  Heart,
  Images,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  Settings2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  AssetLibraryBatchRequest,
  AssetLibraryFolder,
  AssetLibraryItem,
  AssetLibraryListQuery,
  WorkspaceUsageResponse,
} from "@ai-canvas-cloud/contracts";
import { CloudApiError, requestCloudJson } from "@/api/cloudApiClient";
import { useAuthStore } from "@/features/auth/useAuthStore";
import { writeWorkspaceImageAsset } from "@/features/imageAssets/runtime";
import { formatStorageBytes } from "@/features/storage/storageOverview";
import { platformBridge } from "@/platform";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import { useProjectStore } from "@/store/useProjectStore";
import { themeClasses } from "@/styles/themeClasses";
import { libraryApi } from "./api";
import {
  LIBRARY_DRAG_TYPE,
  LIBRARY_SELECTION_LIMIT,
  validateLibraryUpload,
} from "./model";
import { navigateCanvasPage, useCanvasPage } from "./navigation";
import {
  beginLibraryDrag,
  endLibraryDrag,
  getLibraryScope,
  insertLibraryImage,
  requestLibraryProject,
} from "./runtime";
import { useLibrary } from "./useLibrary";
import { LibraryImage } from "./LibraryImage";
import { LibraryModal } from "./LibraryModal";
import { LibrarySelect } from "./LibrarySelect";

const button = `${themeClasses.secondaryButton} min-h-9 gap-2 px-3 text-xs disabled:cursor-not-allowed disabled:opacity-50`;
const sourceLabels: Record<string, string> = {
  upload: "上传",
  generated: "生成",
  edit: "编辑",
  crop: "裁剪",
};
type LibraryUpload = {
  file: File;
  idempotencyKey: string;
  folderId: string | null;
};

export function LibraryBrowser({ compact = false }: { compact?: boolean }) {
  const session = useAuthStore((state) => state.session);
  return (
    <ScopedLibraryBrowser
      key={`${session?.user.id}:${session?.workspace.id}`}
      compact={compact}
    />
  );
}

function ScopedLibraryBrowser({ compact }: { compact: boolean }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [detail, setDetail] = useState<AssetLibraryItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [movingTo, setMovingTo] = useState("");
  const [folderEditor, setFolderEditor] = useState<{
    id?: string;
    name: string;
    key: string;
  } | null>(null);
  const [managingFolders, setManagingFolders] = useState(false);
  const [usage, setUsage] = useState<WorkspaceUsageResponse | null>(null);
  const [uploading, setUploading] = useState("");
  const [failedUploads, setFailedUploads] = useState<LibraryUpload[]>([]);
  const [actionError, setActionError] = useState("");
  const uploadRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const scope = getLibraryScope();
  const navigating = useCanvasPage((state) => state.pending);
  const trash = filter === "trash";
  const query: AssetLibraryListQuery = {
    search,
    state: trash ? "trash" : "active",
    ...(filter === "unclassified"
      ? { folderId: null }
      : filter !== "all" && !trash
        ? { folderId: filter }
        : {}),
    ...(favoriteOnly && !trash ? { favorite: true } : {}),
  };
  const library = useLibrary(query);
  useEffect(() => {
    const loaded = new Set(library.items.map((item) => item.id));
    setSelection((current) => current.filter((id) => loaded.has(id)));
  }, [library.items]);
  const notify = useFeedbackStore((state) => state.notify);
  const confirm = useFeedbackStore((state) => state.confirm);
  const alive = () => mounted.current && scope === getLibraryScope();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      void requestCloudJson<WorkspaceUsageResponse>(
        "/workspaces/current/usage",
        { signal: controller.signal },
      )
        .then((value) => {
          if (!controller.signal.aborted) setUsage(value);
        })
        .catch(() => undefined);
    };
    if (!compact) {
      refresh();
      window.addEventListener("focus", refresh);
    }
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [compact, library.items]);

  const reportError = (error: unknown) => {
    if (alive()) {
      setActionError(error instanceof Error ? error.message : "请重试");
      notify({
        tone: "error",
        title: "操作未完成",
        message: error instanceof Error ? error.message : "请重试",
      });
    }
  };
  const run = async (operation: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setActionError("");
    try {
      await operation();
      if (alive()) {
        library.refresh();
        setSelection([]);
      }
    } catch (error) {
      reportError(error);
    } finally {
      if (alive()) setBusy(false);
    }
  };
  const changeFilter = (next: string) => {
    setFilter(next);
    setSelection([]);
    setDetail(null);
  };
  const add = async (item: AssetLibraryItem) => {
    if (!useProjectStore.getState().activeProjectId) {
      requestLibraryProject(item);
      return;
    }
    setBusy(true);
    try {
      await insertLibraryImage(item);
      if (alive()) {
        setDetail(null);
        await navigateCanvasPage("canvas");
        notify({ tone: "success", title: "已添加到画布", message: item.name });
      }
    } catch (error) {
      reportError(error);
    } finally {
      if (alive()) setBusy(false);
    }
  };

  const batch = (
    action: Omit<AssetLibraryBatchRequest, "ids">,
    ids = selection,
  ) => {
    void run(async () => {
      await libraryApi.batch({ ...action, ids } as AssetLibraryBatchRequest);
      setDetail(null);
    });
  };
  const trashItems = async (ids = selection) => {
    if (
      await confirm({
        title: "移入回收站？",
        message:
          "图片保留 30 天，已在画布中使用的图片不受影响。回收站期间仍占用存储空间。",
        confirmLabel: "移入回收站",
        tone: "danger",
      })
    )
      batch({ action: "trash" }, ids);
  };
  const toggleSelection = (id: string) => {
    setSelection((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : current.length < LIBRARY_SELECTION_LIMIT
          ? [...current, id]
          : current,
    );
  };
  const download = async (item: AssetLibraryItem) => {
    setBusy(true);
    try {
      const blob = await platformBridge.loadWorkspaceAssetBlob(
        `cloud-assets/${item.assetId}`,
      );
      if (!alive()) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      const extension =
        item.mimeType === "image/jpeg"
          ? ".jpg"
          : item.mimeType === "image/webp"
            ? ".webp"
            : ".png";
      anchor.download = /\.(png|jpe?g|webp)$/i.test(item.name)
        ? item.name
        : `${item.name}${extension}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      reportError(error);
    } finally {
      if (alive()) setBusy(false);
    }
  };
  const upload = async (files: File[] | LibraryUpload[]) => {
    if (uploading || !files.length) return;
    const destination =
      filter !== "all" && filter !== "unclassified" && !trash ? filter : null;
    const jobs: LibraryUpload[] = files.map((entry) =>
      "file" in entry
        ? entry
        : {
            file: entry,
            idempotencyKey: `asset_upload_${crypto.randomUUID()}`,
            folderId: destination,
          },
    );
    const failed: LibraryUpload[] = [];
    setFailedUploads([]);
    for (const [index, job] of jobs.entries()) {
      const { file } = job;
      if (!alive()) break;
      setUploading(`${index + 1}/${files.length} · ${file.name}`);
      try {
        validateLibraryUpload(file);
        await writeWorkspaceImageAsset({
          pathSegments: ["library", "uploads"],
          fileName: file.name,
          blob: file,
          purpose: "image",
          libraryFolderId: job.folderId,
          idempotencyKey: job.idempotencyKey,
          assertActive: () => {
            if (!alive()) throw new Error("上传会话已结束");
          },
        });
      } catch (error) {
        failed.push(
          error instanceof CloudApiError &&
            error.code === "ASSET_UPLOAD_EXPIRED"
            ? { ...job, idempotencyKey: `asset_upload_${crypto.randomUUID()}` }
            : job,
        );
        if (alive())
          notify({
            tone: "error",
            title: `上传失败：${file.name}`,
            message: error instanceof Error ? error.message : "请重试",
          });
      }
    }
    if (alive()) {
      setUploading("");
      setFailedUploads(failed);
      library.refresh();
    }
  };
  const drag = (event: DragEvent, item: AssetLibraryItem) => {
    beginLibraryDrag(item);
    event.dataTransfer.setData(LIBRARY_DRAG_TYPE, item.id);
    event.dataTransfer.effectAllowed = "copy";
  };
  const saveFolder = (event: FormEvent) => {
    event.preventDefault();
    if (!folderEditor) return;
    void run(async () => {
      if (folderEditor.id)
        await libraryApi.renameFolder(folderEditor.id, folderEditor.name);
      else await libraryApi.createFolder(folderEditor.name, folderEditor.key);
      setFolderEditor(null);
    });
  };
  const deleteFolder = async (folder: AssetLibraryFolder) => {
    if (
      await confirm({
        title: `删除文件夹「${folder.name}」？`,
        message: "图片将移入未分类，文件会保留。",
        confirmLabel: "删除文件夹",
        tone: "danger",
      })
    )
      void run(async () => {
        await libraryApi.deleteFolder(folder.id);
        if (filter === folder.id) changeFilter("unclassified");
      });
  };
  const folderOptions = [
    { value: "all", label: "全部图片" },
    { value: "unclassified", label: "未分类" },
    ...library.folders.map((folder) => ({
      value: folder.id,
      label: folder.name,
    })),
    ...(!compact ? [{ value: "trash", label: "回收站" }] : []),
  ];

  return (
    <section
      className={`flex min-h-0 min-w-0 flex-1 flex-col ${compact ? "" : `h-dvh ${themeClasses.canvas}`}`}
      aria-label="个人资产库"
    >
      {!compact && (
        <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-[var(--border-subtle)] px-5 py-4 sm:px-8">
          <button
            type="button"
            className={button}
            disabled={!!uploading}
            onClick={() => void navigateCanvasPage("canvas")}
          >
            <ArrowLeft size={15} />
            返回画布
          </button>
          <div className="mr-auto flex items-center gap-3">
            <Images size={22} className="text-[var(--accent-violet-strong)]" />
            <div>
              <h1 className="text-lg font-semibold tracking-tight">个人资产</h1>
              <p className="text-xs text-[var(--text-muted)]">
                让每一次创作，都能继续使用
              </p>
            </div>
          </div>
          {usage && (
            <span
              className="text-xs tabular-nums text-[var(--text-muted)]"
              title="包含所有画布、个人资产及回收站，同一文件只计一次"
            >
              存储 {formatStorageBytes(usage.storage.totalBytes)} /{" "}
              {formatStorageBytes(usage.storage.quotaBytes)}
            </span>
          )}
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={() =>
              setFolderEditor({ name: "", key: crypto.randomUUID() })
            }
          >
            <FolderPlus size={15} />
            新建文件夹
          </button>
          <button
            type="button"
            className="inline-flex min-h-9 items-center gap-2 rounded-xl bg-[var(--accent-violet)] px-4 text-xs font-medium text-white disabled:opacity-50"
            disabled={!!uploading || trash}
            onClick={() => uploadRef.current?.click()}
          >
            <Upload size={15} />
            上传图片
          </button>
          <input
            ref={uploadRef}
            type="file"
            hidden
            multiple
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              void upload(files);
            }}
          />
        </header>
      )}
      <div className="flex min-h-0 flex-1">
        {!compact && (
          <aside
            className="hidden w-52 shrink-0 overflow-y-auto border-r border-[var(--border-subtle)] p-4 md:block"
            aria-label="资产分类"
          >
            {[
              { id: "all", name: "全部图片", icon: Images },
              { id: "favorites", name: "收藏", icon: Heart },
              { id: "unclassified", name: "未分类", icon: Folder },
            ].map(({ id, name, icon: Icon }) => (
              <button
                key={id}
                type="button"
                disabled={!!uploading}
                onClick={() => {
                  setFavoriteOnly(id === "favorites");
                  changeFilter(id === "favorites" ? "all" : id);
                }}
                className={`mb-1 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition hover:bg-[var(--control-bg-hover)] ${(id === "favorites" ? favoriteOnly : !favoriteOnly && filter === id) ? "bg-[var(--control-bg-hover)] font-medium" : "text-[var(--text-secondary)]"}`}
              >
                <Icon size={16} />
                {name}
              </button>
            ))}
            <div className="mb-2 mt-6 flex items-center justify-between px-3 text-[11px] text-[var(--text-muted)]">
              <span>文件夹</span>
              <button
                type="button"
                className={themeClasses.iconButton}
                aria-label="管理文件夹"
                onClick={() => setManagingFolders(true)}
              >
                <Settings2 size={14} />
              </button>
            </div>
            {library.folders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                disabled={!!uploading}
                onClick={() => {
                  setFavoriteOnly(false);
                  changeFilter(folder.id);
                }}
                title={folder.name}
                className={`mb-1 flex w-full min-w-0 items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-[var(--control-bg-hover)] ${filter === folder.id ? "bg-[var(--control-bg-hover)]" : "text-[var(--text-secondary)]"}`}
              >
                <Folder size={15} className="shrink-0" />
                <span className="truncate">{folder.name}</span>
              </button>
            ))}
            <button
              type="button"
              disabled={!!uploading}
              className="mt-6 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[var(--text-muted)] hover:bg-[var(--control-bg-hover)]"
              onClick={() => {
                setFavoriteOnly(false);
                changeFilter("trash");
              }}
            >
              <Trash2 size={16} />
              回收站
            </button>
          </aside>
        )}
        <main
          className={`flex min-h-0 min-w-0 flex-1 flex-col ${compact ? "p-2.5" : "px-4 py-5 sm:px-8"}`}
        >
          <div
            className={`flex shrink-0 flex-wrap items-center gap-2 ${compact ? "mb-3" : "mb-5"}`}
          >
            <label
              className={`relative min-w-0 ${compact ? "w-full" : "mr-auto w-72"}`}
            >
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-3 text-[var(--text-muted)]"
              />
              <input
                type="search"
                aria-label="搜索资产名称"
                value={search}
                disabled={!!uploading}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setSelection([]);
                }}
                placeholder="搜索图片名称…"
                className={`${themeClasses.input} h-10 w-full pl-9 pr-3 text-xs`}
              />
            </label>
            <LibrarySelect
              label="文件夹筛选"
              value={filter}
              disabled={!!uploading}
              onChange={changeFilter}
              options={folderOptions}
            />
            <button
              type="button"
              aria-pressed={favoriteOnly}
              disabled={trash || !!uploading}
              className={button}
              onClick={() => {
                setFavoriteOnly(!favoriteOnly);
                setSelection([]);
              }}
            >
              <Heart size={14} fill={favoriteOnly ? "currentColor" : "none"} />
              收藏
            </button>
            {compact ? (
              <button
                type="button"
                disabled={navigating}
                onClick={() => void navigateCanvasPage("assets")}
                className={`${button} ml-auto`}
              >
                {navigating ? (
                  <LoaderCircle size={14} className="animate-spin" />
                ) : (
                  <Settings2 size={14} />
                )}
                管理资产
              </button>
            ) : (
              <button
                type="button"
                className={button}
                onClick={() => {
                  setSelecting(!selecting);
                  setSelection([]);
                }}
              >
                {selecting ? <X size={14} /> : <Check size={14} />}
                {selecting ? "取消多选" : "多选"}
              </button>
            )}
            {!compact && (
              <button
                type="button"
                className={`${button} md:hidden`}
                onClick={() => setManagingFolders(true)}
              >
                文件夹管理
              </button>
            )}
          </div>
          {!!uploading && (
            <div
              role="status"
              className="mb-3 flex items-center gap-2 truncate rounded-xl border border-[var(--border-subtle)] p-3 text-xs"
            >
              <LoaderCircle size={15} className="shrink-0 animate-spin" />
              <span className="truncate">正在上传 {uploading}</span>
            </div>
          )}
          {failedUploads.length > 0 && (
            <div
              role="alert"
              className="mb-3 flex flex-wrap items-center gap-3 text-xs text-red-400"
            >
              <span>{failedUploads.length} 张上传失败，成功图片已保留</span>
              <button
                type="button"
                className={button}
                disabled={!!uploading}
                onClick={() => void upload(failedUploads)}
              >
                重试失败图片
              </button>
            </div>
          )}
          {trash && (
            <p className="mb-3 text-xs leading-5 text-[var(--text-muted)]">
              回收站图片保留 30 天，期间占用存储空间。恢复后可再次添加到画布。
            </p>
          )}
          {selecting && (
            <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--control-bg)] p-3 text-xs">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  aria-label="选择已加载图片，最多100张"
                  checked={
                    selection.length > 0 &&
                    selection.length ===
                      Math.min(library.items.length, LIBRARY_SELECTION_LIMIT)
                  }
                  onChange={(event) =>
                    setSelection(
                      event.target.checked
                        ? library.items
                            .slice(0, LIBRARY_SELECTION_LIMIT)
                            .map((item) => item.id)
                        : [],
                    )
                  }
                />
                已选 {selection.length} / 最多100张
              </label>
              {trash ? (
                <button
                  type="button"
                  className={button}
                  disabled={!selection.length || busy}
                  onClick={() => batch({ action: "restore" })}
                >
                  恢复
                </button>
              ) : (
                <>
                  <select
                    aria-label="移动到文件夹"
                    value={movingTo}
                    onChange={(event) => setMovingTo(event.target.value)}
                    className={`${themeClasses.input} h-9 max-w-40 px-2`}
                  >
                    <option value="">未分类</option>
                    {library.folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!selection.length || busy}
                    className={button}
                    onClick={() =>
                      batch({
                        action: "move",
                        folderId: movingTo || null,
                      } as Omit<AssetLibraryBatchRequest, "ids">)
                    }
                  >
                    移动
                  </button>
                  <button
                    type="button"
                    disabled={!selection.length || busy}
                    className={button}
                    onClick={() =>
                      batch({ action: "favorite", favorite: true } as Omit<
                        AssetLibraryBatchRequest,
                        "ids"
                      >)
                    }
                  >
                    收藏
                  </button>
                  <button
                    type="button"
                    disabled={!selection.length || busy}
                    className={button}
                    onClick={() =>
                      batch({ action: "favorite", favorite: false } as Omit<
                        AssetLibraryBatchRequest,
                        "ids"
                      >)
                    }
                  >
                    取消收藏
                  </button>
                  <button
                    type="button"
                    disabled={!selection.length || busy}
                    className={button}
                    onClick={() => void trashItems()}
                  >
                    移入回收站
                  </button>
                </>
              )}
            </div>
          )}
          {library.error && (
            <div
              role="alert"
              className="mb-3 flex flex-wrap items-center gap-3 text-xs text-red-400"
            >
              <span>{library.error}</span>
              <button
                type="button"
                className={button}
                onClick={library.refresh}
              >
                重新加载
              </button>
            </div>
          )}
          <div
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
            aria-busy={library.loading}
          >
            {library.items.length > 0 ? (
              <div
                className={`grid gap-3 ${compact ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"}`}
              >
                {library.items.map((item) => (
                  <article
                    key={item.id}
                    className="group min-w-0 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--control-bg)] transition-colors hover:border-[var(--accent-violet-muted)] [content-visibility:auto] [contain-intrinsic-size:200px]"
                  >
                    <div className="relative aspect-square">
                      <button
                        type="button"
                        draggable={!trash && !selecting}
                        onDragStart={(event) => drag(event, item)}
                        onDragEnd={endLibraryDrag}
                        onClick={() =>
                          selecting ? toggleSelection(item.id) : setDetail(item)
                        }
                        className="block h-full w-full"
                        aria-label={`${selecting ? "选择" : "查看"} ${item.name}`}
                      >
                        <LibraryImage item={item} />
                      </button>
                      {selecting ? (
                        <input
                          type="checkbox"
                          className="absolute left-2 top-2 h-4 w-4 accent-violet-500"
                          aria-label={`选择 ${item.name}`}
                          checked={selection.includes(item.id)}
                          disabled={
                            busy ||
                            (!selection.includes(item.id) &&
                              selection.length >= LIBRARY_SELECTION_LIMIT)
                          }
                          onChange={() => toggleSelection(item.id)}
                        />
                      ) : (
                        item.favorite && (
                          <Heart
                            size={14}
                            fill="currentColor"
                            className="pointer-events-none absolute right-2 top-2 h-6 w-6 rounded-full bg-black/55 p-1 text-white"
                          />
                        )
                      )}
                    </div>
                    <div className={`${compact ? "px-2 py-2" : "px-3 py-3"}`}>
                      <p
                        title={item.name}
                        className={`truncate font-medium ${compact ? "text-[10px]" : "text-xs"}`}
                      >
                        {item.name}
                      </p>
                      <p className="mt-1 truncate text-[10px] tabular-nums text-[var(--text-muted)]">
                        {item.width && item.height
                          ? `${item.width} × ${item.height}`
                          : "原图"}{" "}
                        · {formatStorageBytes(item.byteSize)}
                      </p>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              !library.loading &&
              !library.error && (
                <div className="flex min-h-48 flex-col items-center justify-center px-4 py-12 text-center">
                  <Images
                    size={30}
                    strokeWidth={1.3}
                    className="mb-4 text-[var(--text-muted)]"
                  />
                  <h2 className="text-sm font-medium">
                    {search
                      ? "没有找到匹配的图片"
                      : trash
                        ? "回收站是空的"
                        : "这里还没有图片"}
                  </h2>
                  <p className="mt-2 max-w-xs text-xs leading-6 text-[var(--text-muted)]">
                    {search
                      ? "试试其他名称，或调整筛选条件。"
                      : trash
                        ? "移入回收站的图片会在这里保留 30 天。"
                        : "上传、生成、编辑或裁剪后的成品图会自动保存在个人资产中。"}
                  </p>
                </div>
              )
            )}
            <div className="flex justify-center py-5">
              {library.loading ? (
                <span
                  role="status"
                  className="flex items-center gap-2 text-xs text-[var(--text-muted)]"
                >
                  <LoaderCircle size={14} className="animate-spin" />
                  正在加载…
                </span>
              ) : library.cursor ? (
                <button
                  type="button"
                  className={button}
                  onClick={() => void library.loadMore()}
                >
                  加载更多
                </button>
              ) : (
                library.items.length > 0 && (
                  <span className="text-[10px] text-[var(--text-muted)]">
                    已加载全部 {library.items.length} 张图片
                  </span>
                )
              )}
            </div>
          </div>
        </main>
      </div>
      {detail && (
        <LibraryModal
          wide
          title={detail.name}
          onClose={() => {
            if (!busy) setDetail(null);
          }}
        >
          {actionError && (
            <p role="alert" className="px-5 pt-3 text-xs text-red-400">
              {actionError}
            </p>
          )}
          <div className="grid min-w-0 md:grid-cols-[minmax(0,1fr)_280px]">
            <div className="h-[min(50dvh,480px)] min-w-0 bg-[var(--control-bg)] p-3 md:h-[min(65dvh,620px)]">
              <LibraryImage item={detail} original />
            </div>
            <div className="flex min-w-0 flex-col gap-4 p-5">
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  void run(async () => {
                    const result = await libraryApi.update(detail.id, {
                      name: String(form.get("name")),
                    });
                    setDetail(result.item);
                  });
                }}
              >
                <label
                  className="text-xs text-[var(--text-muted)]"
                  htmlFor="library-item-name"
                >
                  图片名称
                </label>
                <input
                  key={`${detail.id}:${detail.name}`}
                  id="library-item-name"
                  name="name"
                  required
                  defaultValue={detail.name}
                  disabled={busy || trash}
                  className={`${themeClasses.input} h-10 w-full px-3 text-xs`}
                />
                <button
                  type="submit"
                  disabled={busy || trash}
                  className={button}
                >
                  <Pencil size={13} />
                  保存名称
                </button>
              </form>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-3 text-xs">
                <dt className="text-[var(--text-muted)]">尺寸</dt>
                <dd>
                  {detail.width && detail.height
                    ? `${detail.width} × ${detail.height}`
                    : "未知"}
                </dd>
                <dt className="text-[var(--text-muted)]">大小</dt>
                <dd>{formatStorageBytes(detail.byteSize)}</dd>
                <dt className="text-[var(--text-muted)]">来源</dt>
                <dd>{sourceLabels[detail.source] ?? detail.source}</dd>
                <dt className="text-[var(--text-muted)]">收录时间</dt>
                <dd>{new Date(detail.collectedAt).toLocaleString("zh-CN")}</dd>
                {detail.trashExpiresAt && (
                  <>
                    <dt className="text-[var(--text-muted)]">保留至</dt>
                    <dd>
                      {new Date(detail.trashExpiresAt).toLocaleString("zh-CN")}
                    </dd>
                  </>
                )}
              </dl>
              {!trash && (
                <label className="flex items-center gap-2 text-xs">
                  文件夹
                  <select
                    aria-label="图片所属文件夹"
                    disabled={busy}
                    value={detail.folderId ?? ""}
                    className={`${themeClasses.input} min-w-0 flex-1 px-2 py-2`}
                    onChange={(event) => {
                      const folderId = event.target.value || null;
                      void run(async () => {
                        const result = await libraryApi.update(detail.id, {
                          folderId,
                        });
                        setDetail(result.item);
                      });
                    }}
                  >
                    <option value="">未分类</option>
                    {library.folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="mt-auto flex flex-wrap gap-2">
                {trash ? (
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => batch({ action: "restore" }, [detail.id])}
                  >
                    恢复图片
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className={button}
                      disabled={busy}
                      onClick={() => {
                        setDetail(null);
                        void add(detail);
                      }}
                    >
                      <Plus size={14} />
                      添加到画布
                    </button>
                    <button
                      type="button"
                      aria-label={detail.favorite ? "取消收藏图片" : "收藏图片"}
                      className={button}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const result = await libraryApi.update(detail.id, {
                            favorite: !detail.favorite,
                          });
                          setDetail(result.item);
                        })
                      }
                    >
                      <Heart
                        size={14}
                        fill={detail.favorite ? "currentColor" : "none"}
                      />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => void download(detail)}
                >
                  <Download size={14} />
                  下载原图
                </button>
                {!trash && (
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => {
                      setDetail(null);
                      void trashItems([detail.id]);
                    }}
                    aria-label="移入回收站"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </LibraryModal>
      )}
      {managingFolders && (
        <LibraryModal
          title="管理文件夹"
          onClose={() => {
            if (!busy) setManagingFolders(false);
          }}
        >
          <div className="space-y-2 p-5">
            {library.folders.map((folder) => (
              <div key={folder.id} className="flex items-center gap-2">
                <Folder size={15} />
                <span
                  title={folder.name}
                  className="min-w-0 flex-1 truncate text-sm"
                >
                  {folder.name}
                </span>
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    setManagingFolders(false);
                    setFolderEditor({
                      id: folder.id,
                      name: folder.name,
                      key: crypto.randomUUID(),
                    });
                  }}
                  aria-label={`重命名 ${folder.name}`}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    setManagingFolders(false);
                    void deleteFolder(folder);
                  }}
                  aria-label={`删除 ${folder.name}`}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {!library.folders.length && (
              <p className="text-sm text-[var(--text-muted)]">还没有文件夹</p>
            )}
            <button
              type="button"
              className={`${button} mt-3`}
              onClick={() => {
                setManagingFolders(false);
                setFolderEditor({ name: "", key: crypto.randomUUID() });
              }}
            >
              <FolderPlus size={14} />
              新建文件夹
            </button>
          </div>
        </LibraryModal>
      )}
      {folderEditor && (
        <LibraryModal
          title={folderEditor.id ? "重命名文件夹" : "新建文件夹"}
          onClose={() => {
            if (!busy) setFolderEditor(null);
          }}
        >
          {actionError && (
            <p role="alert" className="px-5 pt-3 text-xs text-red-400">
              {actionError}
            </p>
          )}
          <form onSubmit={saveFolder} className="space-y-4 p-5">
            <label className="block text-xs text-[var(--text-secondary)]">
              文件夹名称
              <input
                required
                aria-label="文件夹名称"
                value={folderEditor.name}
                onChange={(event) =>
                  setFolderEditor({ ...folderEditor, name: event.target.value })
                }
                className={`${themeClasses.input} mt-2 h-10 w-full px-3 text-sm`}
              />
            </label>
            <p className="text-xs text-[var(--text-muted)]">
              支持单层文件夹，名称最多 80 个字符。
            </p>
            <button
              type="submit"
              disabled={busy || !folderEditor.name.trim()}
              className={button}
            >
              {busy ? "保存中…" : "保存"}
            </button>
          </form>
        </LibraryModal>
      )}
    </section>
  );
}
