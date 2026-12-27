import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle, RefreshCw } from "lucide-react";
import {
  MODEL_TABS,
  type DraftProviderProfile,
} from "@/components/toolbar/settingsModel";
import { SettingsSubdialog } from "@/components/toolbar/SettingsSubdialog";
import {
  SettingsEmpty,
  SettingsSearch,
} from "@/components/toolbar/SettingsLayout";
import { ModelOptionIcon } from "@/components/icons/ModelOptionIcon";

import type { ModelCategory, ModelEntry } from "@/types";
import { validateProviderProfileDraft } from "./providerConfig";
import {
  ProviderModelsDiscoveryController,
  type DiscoveredProviderModel,
  type ProviderModelImportSelection,
} from "./providerModelDiscovery";

interface ImportItem extends DiscoveredProviderModel {
  category: ModelCategory;
  alreadyImported: boolean;
}

interface DiscoveryResult {
  models: DiscoveredProviderModel[];
  baseUrl: string;
  discardedCount: number;
  truncated: boolean;
  ignoredQuery: boolean;
  ignoredFragment: boolean;
}

export interface ProviderModelImportDialogProps {
  open: boolean;
  draft: DraftProviderProfile | null;
  existingEntries: readonly ModelEntry[];
  onClose: () => void;
  onAddModel: (input: {
    baseUrl: string;
    discoveredModelIds: string[];
    selectedModels: ProviderModelImportSelection[];
  }) => Promise<void>;
}

type CategoryFilter = "all" | ModelCategory;

export function ProviderModelImportDialog({
  open,
  draft,
  existingEntries,
  onClose,
  onAddModel,
}: ProviderModelImportDialogProps) {
  const [items, setItems] = useState<ImportItem[]>([]);
  const [result, setResult] = useState<DiscoveryResult | null>(null);
  const [error, setError] = useState<{
    message: string;
    responsePreview?: string;
  } | null>(null);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [collapsedCategories, setCollapsedCategories] = useState<
    ReadonlySet<ModelCategory>
  >(() => new Set());
  const [phase, setPhase] = useState<"idle" | "loading" | "ready">("idle");
  const [saving, setSaving] = useState(false);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState("");
  const discoveryController = useRef(new ProviderModelsDiscoveryController());
  const abortController = useRef<AbortController | null>(null);
  const wasOpen = useRef(false);

  const requestDiscovery = useCallback(async () => {
    if (!draft) return;
    const diagnostic = validateProviderProfileDraft(draft, draft.apiKey);
    if (diagnostic) {
      setError({ message: diagnostic.message });
      setPhase("idle");
      return;
    }

    abortController.current?.abort();
    const controller = new AbortController();
    abortController.current = controller;
    setSelection(new Set());
    setNotice("");
    setPhase("loading");
    setError(null);

    const response = await discoveryController.current.discover({
      providerProfileId: draft.id,
      baseUrl: draft.baseUrl,
      apiKey: draft.apiKey,
      signal: controller.signal,
    });
    if (abortController.current !== controller) return;
    if (!response.ok) {
      if (response.error.code !== "cancelled") {
        setError({
          message: response.error.message,
          ...(response.error.responsePreview
            ? { responsePreview: response.error.responsePreview }
            : {}),
        });
      }
      setPhase("idle");
      return;
    }

    const existingCategories = new Map(
      existingEntries
        .filter((entry) => entry.providerProfileId === draft.id)
        .map((entry) => [entry.modelId, entry.category]),
    );
    setItems(
      response.models.map((model) => ({
        ...model,
        category:
          draft.protocol === "custom-http-image-v1"
            ? "image"
            : (existingCategories.get(model.modelId) ??
              model.suggestedCategory),
        alreadyImported: existingCategories.has(model.modelId),
      })),
    );
    setResult({
      models: response.models,
      baseUrl: response.baseUrl,
      discardedCount: response.discardedCount,
      truncated: response.truncated,
      ignoredQuery: response.ignoredQuery,
      ignoredFragment: response.ignoredFragment,
    });
    setPhase("ready");
  }, [draft, existingEntries]);

  useEffect(() => {
    if (open && !wasOpen.current) void requestDiscovery();
    if (!open && wasOpen.current) abortController.current?.abort();
    wasOpen.current = open;
  }, [open, requestDiscovery]);

  useEffect(() => () => abortController.current?.abort(), []);

  useEffect(() => {
    if (open) return;
    setItems([]);
    setResult(null);
    setError(null);
    setQuery("");
    setCategoryFilter("all");
    setCollapsedCategories(new Set());
    setSelection(new Set());
    setNotice("");
    setSaving(false);
    setPhase("idle");
  }, [open]);

  const queryMatchedItems = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return items.filter(
      (item) =>
        !normalizedQuery ||
        item.modelId.toLowerCase().includes(normalizedQuery),
    );
  }, [items, query]);

  const visibleItems = useMemo(
    () =>
      categoryFilter === "all"
        ? queryMatchedItems
        : queryMatchedItems.filter((item) => item.category === categoryFilter),
    [categoryFilter, queryMatchedItems],
  );

  const categoryCounts = useMemo(
    () => ({
      all: queryMatchedItems.length,
      chat: queryMatchedItems.filter((item) => item.category === "chat").length,
      image: queryMatchedItems.filter((item) => item.category === "image")
        .length,
      video: queryMatchedItems.filter((item) => item.category === "video")
        .length,
    }),
    [queryMatchedItems],
  );

  const toggleCategory = (category: ModelCategory) => {
    setCollapsedCategories((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  };

  if (!open || !draft) return null;
  const imageOnly = draft.protocol === "custom-http-image-v1";
  const tabs = MODEL_TABS.filter((tab) => !imageOnly || tab.id === "image");
  const ready = phase === "ready" && !!result;
  const selected = items.filter(
    (item) => !item.alreadyImported && selection.has(item.modelId),
  );
  const groups = tabs
    .map((tab) => ({
      ...tab,
      rows: visibleItems.filter((item) => item.category === tab.id),
    }))
    .filter((group) => group.rows.length);
  const selectable = groups
    .filter((group) => !collapsedCategories.has(group.id))
    .flatMap((group) => group.rows.filter((item) => !item.alreadyImported));
  const allSelected =
    !!selectable.length &&
    selectable.every((item) => selection.has(item.modelId));

  function choose(rows: ImportItem[], checked: boolean) {
    setNotice("");
    setSelection((current) => {
      const next = new Set(current);
      for (const row of rows) {
        if (checked) next.add(row.modelId);
        else next.delete(row.modelId);
      }
      return next;
    });
  }
  async function addSelected() {
    if (!result || saving || !selected.length) return;
    setSaving(true);
    setError(null);
    try {
      await onAddModel({
        baseUrl: result.baseUrl,
        discoveredModelIds: result.models.map((item) => item.modelId),
        selectedModels: selected.map(({ modelId, category }) => ({
          modelId,
          category,
        })),
      });
      setItems((current) =>
        current.map((item) =>
          selection.has(item.modelId)
            ? { ...item, alreadyImported: true }
            : item,
        ),
      );
      setNotice(`已添加 ${selected.length} 个模型`);
      setSelection(new Set());
    } catch {
      setError({
        message: "添加失败，请检查服务商名称和浏览器存储权限后重试。",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsSubdialog
      id="provider-model-import-title"
      title="获取模型列表"
      description={draft.name}
      size="wide"
      closeLabel="关闭模型列表"
      onClose={onClose}
      busy={saving}
      toolbar={
        ready && (
          <div className="space-y-3">
            <div className="flex gap-2 items-center">
              <div className="flex-1 min-w-0">
                <SettingsSearch
                  label="搜索模型 ID"
                  value={query}
                  onChange={(value) => {
                    setQuery(value);
                    setCollapsedCategories(new Set());
                  }}
                />
              </div>
              <button
                type="button"
                className="sc-icon"
                onClick={() => void requestDiscovery()}
                aria-label="重新获取模型列表"
                title="重新获取模型列表"
                disabled={saving}
              >
                <RefreshCw size={15} />
              </button>
            </div>
            <div
              className="sc-choice w-fit"
              role="group"
              aria-label="按模型类型筛选"
            >
              {[{ id: "all" as const, label: "全部" }, ...tabs].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={categoryFilter === tab.id}
                  onClick={() => {
                    setCategoryFilter(tab.id);
                    setCollapsedCategories(new Set());
                  }}
                >
                  {tab.label} {categoryCounts[tab.id]}
                </button>
              ))}
            </div>
            {error && (
              <p className="sc-error" role="alert">
                {error.message}
              </p>
            )}
          </div>
        )
      }
      footer={
        ready && (
          <>
            <label className="mr-auto flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                className="sc-checkbox"
                checked={allSelected}
                disabled={!selectable.length || saving}
                onChange={(e) => choose(selectable, e.target.checked)}
              />
              全选可见项
            </label>
            {notice ? (
              <span role="status" className="text-xs text-[var(--sc-ok)]">
                {notice}
              </span>
            ) : (
              <button
                type="button"
                className="sc-button"
                onClick={onClose}
                disabled={saving}
              >
                取消
              </button>
            )}
            <button
              type="button"
              className="sc-button sc-primary"
              disabled={saving || (!notice && !selected.length)}
              onClick={notice ? onClose : () => void addSelected()}
            >
              {notice
                ? "完成"
                : saving
                  ? "正在添加"
                  : `添加所选 (${selected.length})`}
            </button>
          </>
        )
      }
    >
      {phase === "loading" && (
        <SettingsEmpty>
          <LoaderCircle className="mr-2 inline animate-spin" size={16} />
          正在获取模型目录
        </SettingsEmpty>
      )}
      {!ready && error && (
        <div className="space-y-3">
          <p role="alert" className="sc-error">
            {error.message}
          </p>
          {error.responsePreview && (
            <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--control-bg)] p-3 text-xs text-[var(--text-muted)]">
              {error.responsePreview}
            </pre>
          )}
          <button
            type="button"
            className="sc-button"
            onClick={() => void requestDiscovery()}
          >
            <RefreshCw size={14} />
            重试
          </button>
        </div>
      )}
      {ready && result && (
        <div className="sc-import">
          {(result.truncated ||
            result.discardedCount > 0 ||
            result.ignoredQuery ||
            result.ignoredFragment) && (
            <p className="sc-hint">
              {result.truncated ? "目录超过 2000 项，已截断。" : ""}
              {result.discardedCount > 0
                ? `已忽略 ${result.discardedCount} 个无效或重复项。`
                : ""}
              {result.ignoredQuery || result.ignoredFragment
                ? "地址中的查询参数或片段已忽略。"
                : ""}
            </p>
          )}
          {groups.length === 0 && <SettingsEmpty>没有匹配的模型</SettingsEmpty>}
          {groups.map(({ id, label, rows }) => {
            const expanded = !collapsedCategories.has(id);
            return (
              <section key={id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 border-b border-[var(--border-subtle)] py-2 text-xs text-[var(--text-muted)]"
                  aria-expanded={expanded}
                  onClick={() => toggleCategory(id)}
                >
                  <ChevronDown
                    size={14}
                    className={expanded ? "" : "-rotate-90"}
                  />
                  {label} · {rows.length}
                </button>
                {expanded &&
                  rows.map((item) => (
                    <div className="sc-import-row" key={item.modelId}>
                      <label className="flex min-w-0 flex-1 items-center gap-3 py-3">
                        <input
                          className="sc-checkbox"
                          type="checkbox"
                          aria-label={`选择 ${item.modelId}`}
                          checked={
                            item.alreadyImported || selection.has(item.modelId)
                          }
                          disabled={item.alreadyImported || saving}
                          onChange={(event) =>
                            choose([item], event.target.checked)
                          }
                        />
                        <ModelOptionIcon model={item} />
                        <span className="min-w-0">
                          <span className="block truncate" title={item.modelId}>
                            {item.modelId}
                          </span>
                          {!imageOnly &&
                            !item.alreadyImported &&
                            item.requiresCategoryConfirmation && (
                              <span className="text-[11px] text-[var(--sc-warn)]">
                                请确认分类
                              </span>
                            )}
                        </span>
                      </label>
                      {item.alreadyImported ? (
                        <span className="sc-tag">
                          <Check size={12} />
                          已添加
                        </span>
                      ) : (
                        !imageOnly && (
                          <select
                            className="sc-select"
                            aria-label={`${item.modelId} 分类`}
                            value={item.category}
                            disabled={saving}
                            onChange={(e) => {
                              const category = e.target.value as ModelCategory;
                              setItems((current) =>
                                current.map((candidate) =>
                                  candidate.modelId === item.modelId
                                    ? {
                                        ...candidate,
                                        category,
                                        requiresCategoryConfirmation: false,
                                      }
                                    : candidate,
                                ),
                              );
                              setCollapsedCategories(new Set());
                            }}
                          >
                            {tabs.map((tab) => (
                              <option key={tab.id} value={tab.id}>
                                {tab.label}
                              </option>
                            ))}
                          </select>
                        )
                      )}
                    </div>
                  ))}
              </section>
            );
          })}
        </div>
      )}
    </SettingsSubdialog>
  );
}
