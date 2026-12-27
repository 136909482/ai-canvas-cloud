import { ProviderConnectionTest } from "./ProviderConnectionTest";
import { ModelEditorDialog } from "./ModelEditorDialog";
import { ProviderCreateDialog } from "./ProviderCreateDialog";
import { SettingsConfirm } from "@/components/toolbar/SettingsSubdialog";
import {
  SettingsSearch,
  SettingsEmpty,
} from "@/components/toolbar/SettingsLayout";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  ChevronDown,
  Clipboard,
  Download,
  Eye,
  EyeOff,
  ExternalLink,
  FileJson,
  FileUp,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { themeClasses } from "@/styles/themeClasses";

import type {
  CustomModelKind,
  ModelEntry,
  ProviderAuthMode,
  ProviderProtocol,
  ProviderProfileConfig,
} from "@/types";
import { CanvasSettingsSwitch } from "@/components/toolbar/settingsComponents";
import { ModelOptionIcon } from "@/components/icons/ModelOptionIcon";
import {
  MODEL_TABS,
  getKindLabel,
  createEmptyDraft,
  createEmptyProviderDraft,
  cx,
  sanitizeDraftModel,
  sanitizeProviderProfile,
  toDraftModel,
  toDraftProviderProfile,
  type DraftModelCard,
  type DraftProviderProfile,
} from "@/components/toolbar/settingsModel";
import {
  getModelDraftValidationMessage,
  validateProviderProfileDraft,
} from "./providerConfig";
import { ProviderModelImportDialog } from "./ProviderModelImportDialog";
import { matchProviderPreset } from "./providerPresets";
import {
  createCustomImageProviderImport,
  createDefaultCustomImageProviderManifest,
  CUSTOM_IMAGE_PROVIDER_LLM_PROMPT,
  parseCustomImageProviderImportText,
  parseCustomImageProviderManifest,
} from "./customImageProviderManifest";

async function copyTextToClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("Clipboard is unavailable");
}

type SettingsSelectOption = { value: string; label: string };

function SettingsSelect({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: string;
  options: SettingsSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
}) {
  return (
    <select
      className="sc-select w-full"
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function ConnectionFields({
  configured,
  children,
}: {
  configured: boolean;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(!configured);
  return (
    <div className="sc-connection">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 py-3 text-left"
      >
        <KeyRound size={15} className="text-[var(--text-muted)]" />
        <span className="font-medium">连接配置</span>
        <span className="ml-auto text-xs text-[var(--text-muted)]">
          {configured ? "已配置" : "待配置"}
        </span>
        <ChevronDown size={14} className={expanded ? "rotate-180" : ""} />
      </button>
      <div hidden={!expanded}>
        <div className="space-y-3 pb-4">{children}</div>
      </div>
    </div>
  );
}

const protocolLabels: Record<ProviderProtocol, string> = {
  "openai-compatible": "OpenAI 兼容",
  dashscope: "阿里百炼",
  "custom-http-image-v1": "自定义图片",
};

function formatManifestFeedback(error: unknown, action: string) {
  const detail = error instanceof Error ? error.message : String(error);
  if (detail.includes("不是有效 JSON")) {
    return `${action}失败：这不是有效的 JSON。请检查括号、引号和逗号。`;
  }
  if (detail.includes("导入文件.defaults.apiKey")) {
    return `${action}失败：导入包不能包含 API Key，请删除密钥后再试。`;
  }
  return `${action}失败：${detail}。请按字段路径检查 Manifest。`;
}

export function LocalVaultSettingsPanel() {
  const {
    config,
    customImageProviderManifests,
    deleteCustomModel,
    deleteProviderProfile,
    persistLocalVault,
    saveCustomModel,
    saveCustomImageProviderManifest,
    saveProviderDiscoveryImport,
    saveProviderProfile,
  } = useSettingsStore(
    useShallow((state) => ({
      config: state.config,
      customImageProviderManifests: state.config.customImageProviderManifests,
      deleteCustomModel: state.deleteCustomModel,
      deleteProviderProfile: state.deleteProviderProfile,
      persistLocalVault: state.persistLocalVault,
      saveCustomModel: state.saveCustomModel,
      saveCustomImageProviderManifest: state.saveCustomImageProviderManifest,
      saveProviderDiscoveryImport: state.saveProviderDiscoveryImport,
      saveProviderProfile: state.saveProviderProfile,
    })),
  );
  const notify = useFeedbackStore((state) => state.notify);
  const [removal, setRemoval] = useState<"provider" | ModelEntry | null>(null);
  const [creatingModel, setCreatingModel] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(
    null,
  );

  const [providerDraft, setProviderDraft] =
    useState<DraftProviderProfile | null>(null);
  const [modelDraft, setModelDraft] = useState<DraftModelCard | null>(null);
  const [showApiKey, setShowApiKey] = useState(false);
  const [isApiKeyEditing, setIsApiKeyEditing] = useState(false);
  const [providerSearch, setProviderSearch] = useState("");
  const [providerPickerOpen, setProviderPickerOpen] = useState(false);
  const [modelFilter, setModelFilter] = useState<CustomModelKind | "all">(
    "all",
  );
  const [manifestText, setManifestText] = useState("");
  const [manifestStatus, setManifestStatus] = useState<string | null>(null);
  const manifestFileRef = useRef<HTMLInputElement | null>(null);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [isModelEditorOpen, setIsModelEditorOpen] = useState(false);
  const [isModelDirty, setIsModelDirty] = useState(false);
  const [modelSaveStatus, setModelSaveStatus] = useState<{
    state: "idle" | "saving" | "saved" | "error";
    message?: string;
  }>({ state: "idle" });
  const [modelCopyState, setModelCopyState] = useState<"idle" | "copied">(
    "idle",
  );
  const [isProviderDirty, setIsProviderDirty] = useState(false);
  const [providerFocusedField, setProviderFocusedField] = useState<
    "name" | "baseUrl" | "apiKey" | null
  >(null);
  const [providerSaveStatus, setProviderSaveStatus] = useState<{
    state: "idle" | "saving" | "saved" | "error";
    message?: string;
  }>({ state: "idle" });
  const providerDraftRevision = useRef(0);
  const modelDraftRevision = useRef(0);
  const modelDraftRef = useRef<DraftModelCard | null>(null);
  const modelDirtyRef = useRef(false);

  const providerModelEntries = useMemo(
    () =>
      config.modelEntries.filter(
        (entry) => entry.providerProfileId === selectedProviderId,
      ),
    [config.modelEntries, selectedProviderId],
  );
  const needle = modelSearch.trim().toLowerCase();
  const matchedModels = providerModelEntries.filter(
    (entry) =>
      !needle ||
      entry.displayName.toLowerCase().includes(needle) ||
      entry.modelId.toLowerCase().includes(needle),
  );
  const filteredModels = matchedModels.filter(
    (entry) => modelFilter === "all" || entry.category === modelFilter,
  );
  const filteredProviderProfiles = useMemo(() => {
    const query = providerSearch.trim().toLowerCase();
    if (!query) return config.providerProfiles;
    return config.providerProfiles.filter((profile) =>
      profile.name.toLowerCase().includes(query),
    );
  }, [config.providerProfiles, providerSearch]);
  const isSavedProviderDraft = Boolean(
    providerDraft &&
    config.providerProfiles.some((profile) => profile.id === providerDraft.id),
  );
  const savedProviderApiKey = providerDraft
    ? (config.providerApiKeys[providerDraft.id] ?? "")
    : "";
  const apiKeyDisplayValue =
    isApiKeyEditing || !savedProviderApiKey
      ? (providerDraft?.apiKey ?? "")
      : showApiKey
        ? savedProviderApiKey
        : "********";
  const activeCustomManifest = providerDraft?.customManifestId
    ? customImageProviderManifests.find(
        (manifest) => manifest.id === providerDraft.customManifestId,
      )
    : undefined;
  const activeProviderPreset = providerDraft
    ? matchProviderPreset(providerDraft.baseUrl)
    : null;

  useEffect(() => {
    if (isProviderDirty) return;
    if (providerDraft?.id && !isSavedProviderDraft) return;
    const profile =
      config.providerProfiles.find(
        (candidate) => candidate.id === selectedProviderId,
      ) ??
      config.providerProfiles[0] ??
      null;
    setSelectedProviderId(profile?.id ?? null);
    setProviderDraft(
      profile ? { ...toDraftProviderProfile(profile), apiKey: "" } : null,
    );
    const manifest = profile?.customManifestId
      ? config.customImageProviderManifests.find(
          (candidate) => candidate.id === profile.customManifestId,
        )
      : undefined;
    setManifestText(
      manifest
        ? JSON.stringify(createCustomImageProviderImport(manifest), null, 2)
        : "",
    );
    setManifestStatus(null);
    setShowApiKey(false);
    setIsApiKeyEditing(false);
  }, [
    config.providerApiKeys,
    config.providerProfiles,
    config.customImageProviderManifests,
    isProviderDirty,
    providerDraft?.id,
    isSavedProviderDraft,
    selectedProviderId,
  ]);

  useEffect(() => {
    modelDraftRef.current = modelDraft;
  }, [modelDraft]);

  const createProvider = (protocol: ProviderProtocol, requestedName = "") => {
    providerDraftRevision.current += 1;
    const draft = createEmptyProviderDraft("image");
    const defaults: Record<ProviderProtocol, Partial<DraftProviderProfile>> = {
      "openai-compatible": {
        name: "OpenAI Compatible",
        authMode: "bearer",
        baseUrl: "https://api.openai.com/v1",
      },
      dashscope: {
        name: "阿里百炼",
        authMode: "bearer",
        baseUrl: "https://dashscope.aliyuncs.com/api/v1",
      },
      "custom-http-image-v1": {
        name: "我的自定义服务商",
        authMode: "bearer",
        baseUrl: "",
      },
    };
    Object.assign(draft, defaults[protocol], {
      protocol,
      ...(requestedName.trim() ? { name: requestedName.trim() } : {}),
    });
    if (protocol === "custom-http-image-v1") {
      const manifest = createDefaultCustomImageProviderManifest("sync");
      saveCustomImageProviderManifest(manifest);
      draft.customManifestId = manifest.id;
      setManifestText(
        JSON.stringify(createCustomImageProviderImport(manifest), null, 2),
      );
    } else {
      setManifestText("");
    }
    setModelSearch("");
    setModelFilter("all");
    setProviderSearch("");
    setSelectedProviderId(draft.id);
    setProviderDraft(draft);
    setShowApiKey(false);
    setIsApiKeyEditing(false);
    setIsProviderDirty(false);
    setProviderFocusedField(null);
    setProviderSaveStatus({ state: "idle" });
    setProviderPickerOpen(false);
  };

  const createModel = () => {
    if (!selectedProviderId) return;
    setCreatingModel(true);
    const draft = createEmptyDraft(
      modelFilter === "all" ? "image" : modelFilter,
    );
    draft.providerProfileId = selectedProviderId;
    draft.status = "available";

    setModelDraft(draft);
    modelDraftRef.current = draft;
    modelDirtyRef.current = false;
    setIsModelDirty(false);
    setModelSaveStatus({ state: "idle" });
    setModelCopyState("idle");
    modelDraftRevision.current += 1;
    setIsModelEditorOpen(true);
  };

  const selectProvider = (id: string) => {
    const profile = config.providerProfiles.find(
      (candidate) => candidate.id === id,
    );
    if (!profile) return;
    providerDraftRevision.current += 1;
    setModelSearch("");
    setModelFilter("all");
    setSelectedProviderId(id);
    setProviderDraft({ ...toDraftProviderProfile(profile), apiKey: "" });
    setShowApiKey(false);
    setIsApiKeyEditing(false);

    setModelDraft(null);
    modelDraftRef.current = null;
    modelDirtyRef.current = false;
    setIsModelEditorOpen(false);
    setIsModelDirty(false);
    setModelSaveStatus({ state: "idle" });
    setIsProviderDirty(false);
    setProviderFocusedField(null);
    setProviderSaveStatus({ state: "idle" });
    const manifest = profile.customManifestId
      ? config.customImageProviderManifests.find(
          (candidate) => candidate.id === profile.customManifestId,
        )
      : undefined;
    setManifestText(
      manifest
        ? JSON.stringify(createCustomImageProviderImport(manifest), null, 2)
        : "",
    );
    setManifestStatus(null);
  };

  const openModelEditor = (id: string) => {
    const entry = config.modelEntries.find((candidate) => candidate.id === id);
    if (!entry) return;
    setCreatingModel(false);
    const draft = toDraftModel(entry);

    setModelDraft(draft);
    modelDraftRef.current = draft;
    modelDirtyRef.current = false;
    setIsModelDirty(false);
    setModelSaveStatus({ state: "idle" });
    setModelCopyState("idle");
    modelDraftRevision.current += 1;
    setIsModelEditorOpen(true);
  };

  const updateProviderDraft = (
    updater: (draft: DraftProviderProfile) => DraftProviderProfile,
  ) => {
    providerDraftRevision.current += 1;
    setProviderDraft((current) => (current ? updater(current) : current));
    setIsProviderDirty(true);
    setProviderSaveStatus({ state: "idle" });
  };

  const focusProviderField = (field: "name" | "baseUrl" | "apiKey") => {
    setProviderFocusedField(field);
    setProviderSaveStatus({ state: "idle" });
  };

  const saveProvider = useCallback(
    async (providerDraftToSave: DraftProviderProfile, revision: number) => {
      const draft = sanitizeProviderProfile(providerDraftToSave);
      const apiKey = draft.apiKey || config.providerApiKeys[draft.id] || "";
      const diagnostic = validateProviderProfileDraft(draft, apiKey);
      if (diagnostic) {
        if (providerDraftRevision.current === revision) {
          setProviderSaveStatus({
            state: "error",
            message: diagnostic.message,
          });
        }
        return;
      }
      const duplicate = config.providerProfiles.find(
        (candidate) =>
          candidate.id !== draft.id &&
          candidate.name.trim().toLocaleLowerCase() ===
            draft.name.trim().toLocaleLowerCase(),
      );
      if (duplicate) {
        if (providerDraftRevision.current === revision) {
          setProviderSaveStatus({
            state: "error",
            message: "服务商名称已存在，请使用另一个名称",
          });
        }
        return;
      }

      const existingProfile = config.providerProfiles.find(
        (candidate) => candidate.id === draft.id,
      );
      // A saved provider's protocol is immutable. The only way to use a
      // different protocol is to create a new provider profile.
      const protocol = existingProfile?.protocol ?? draft.protocol;
      const needsRediscovery =
        (draft.apiKey
          ? draft.apiKey !== (config.providerApiKeys[draft.id] ?? "")
          : false) ||
        (existingProfile?.baseUrl !== undefined &&
          existingProfile.baseUrl !== draft.baseUrl);

      const profile: ProviderProfileConfig = {
        id: draft.id,
        name: draft.name,
        protocol,
        authMode:
          protocol === "custom-http-image-v1" ? draft.authMode : "bearer",
        baseUrl: draft.baseUrl,
        enabled: draft.enabled,
        ...(protocol === "custom-http-image-v1" && draft.customManifestId
          ? { customManifestId: draft.customManifestId }
          : {}),
        imageRequestMode:
          protocol === "openai-compatible" ||
          protocol === "custom-http-image-v1"
            ? draft.imageRequestMode
            : "sync",
        imageResponseFormat: draft.imageResponseFormat,
        createdAt: draft.createdAt,
        updatedAt: draft.updatedAt,
        ...(draft.lastDiscoveryAt && !needsRediscovery
          ? { lastDiscoveryAt: draft.lastDiscoveryAt }
          : {}),
      };
      saveProviderProfile(profile, draft.apiKey || undefined);
      await persistLocalVault();
      if (providerDraftRevision.current !== revision) return;
      setSelectedProviderId(profile.id);
      setProviderDraft({ ...draft, apiKey: "" });
      setIsApiKeyEditing(false);
      setIsProviderDirty(false);
      setProviderSaveStatus({
        state: "saved",
        message: needsRediscovery
          ? "已保存，建议重新获取模型列表"
          : "已自动保存",
      });
    },
    [
      config.providerApiKeys,
      config.providerProfiles,
      persistLocalVault,
      saveProviderProfile,
    ],
  );

  useEffect(() => {
    if (
      !providerDraft ||
      !isProviderDirty ||
      providerFocusedField !== null ||
      providerSaveStatus.state === "saving" ||
      providerSaveStatus.state === "error"
    )
      return;
    const draftApiKey =
      providerDraft.apiKey || config.providerApiKeys[providerDraft.id] || "";
    const hasRequiredFields =
      providerDraft.name.trim().length > 0 &&
      providerDraft.baseUrl.trim().length > 0 &&
      (providerDraft.authMode === "none" || draftApiKey.trim().length > 0);
    if (!hasRequiredFields) return;
    const revision = providerDraftRevision.current;
    const timer = window.setTimeout(() => {
      setProviderSaveStatus({ state: "saving", message: "正在自动保存" });
      void saveProvider(providerDraft, revision).catch(() => {
        if (providerDraftRevision.current === revision) {
          setProviderSaveStatus({
            state: "error",
            message: "本机保存失败，请检查浏览器存储后重试",
          });
        }
      });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [
    isProviderDirty,
    config.providerApiKeys,
    providerDraft,
    providerFocusedField,
    providerSaveStatus.state,
    saveProvider,
  ]);

  const validateAndSaveManifest = async () => {
    if (!providerDraft || providerDraft.protocol !== "custom-http-image-v1")
      return;
    try {
      const parsed = parseCustomImageProviderImportText(manifestText);
      const manifest = parseCustomImageProviderManifest(parsed.manifest, {
        id: providerDraft.customManifestId,
      });
      const manifestJson = JSON.stringify(manifest.submit);
      const hasSizingMapping = [
        "$params.size",
        "$params.width",
        "$params.height",
        "$params.ratio",
        "$params.resolution",
      ].some((variable) => manifestJson.includes(variable));
      saveCustomImageProviderManifest(manifest);
      updateProviderDraft((draft) => ({
        ...draft,
        customManifestId: manifest.id,
        ...(parsed.defaults?.providerName
          ? { name: parsed.defaults.providerName }
          : {}),
        ...(parsed.defaults?.baseUrl
          ? { baseUrl: parsed.defaults.baseUrl }
          : {}),
        ...(parsed.defaults?.authMode
          ? { authMode: parsed.defaults.authMode }
          : {}),
        imageRequestMode:
          manifest.executionMode === "polling" ? "async" : "sync",
      }));
      await persistLocalVault();
      setManifestText(
        JSON.stringify(createCustomImageProviderImport(manifest), null, 2),
      );
      setManifestStatus(
        `Manifest 已验证并保存，当前模式：${
          manifest.executionMode === "polling" ? "异步轮询" : "同步"
        }${
          hasSizingMapping
            ? ""
            : "；未映射画幅/尺寸参数，服务商可能默认生成 1:1"
        }`,
      );
    } catch (error) {
      setManifestStatus(formatManifestFeedback(error, "Manifest 验证"));
    }
  };

  const importManifestFile = async (file: File) => {
    try {
      const text = await file.text();
      const imported = parseCustomImageProviderImportText(text);
      setManifestText(JSON.stringify(imported, null, 2));
      const summary = [
        imported.manifest.executionMode === "polling" ? "异步轮询" : "同步",
        imported.manifest.capabilities.edit ? "支持编辑" : "仅生成",
        imported.defaults?.suggestedModels?.length
          ? `${imported.defaults.suggestedModels.length} 个建议模型`
          : null,
      ]
        .filter(Boolean)
        .join(" · ");
      setManifestStatus(`校验通过：${summary}。点击“验证并保存”确认写入`);
    } catch (error) {
      setManifestStatus(formatManifestFeedback(error, "Manifest 导入"));
    }
  };

  const exportManifest = () => {
    if (!providerDraft?.customManifestId) return;
    const manifest = customImageProviderManifests.find(
      (candidate) => candidate.id === providerDraft.customManifestId,
    );
    if (!manifest) return;
    const payload = createCustomImageProviderImport(manifest, {
      providerName: providerDraft.name,
      baseUrl: providerDraft.baseUrl,
      authMode: providerDraft.authMode,
      suggestedModels: providerModelEntries.map((entry) => ({
        modelId: entry.modelId,
        ...(entry.displayName ? { displayName: entry.displayName } : {}),
      })),
    });
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${providerDraft.name.trim() || "custom-image-provider"}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const closeImportDialog = () => setImportDialogOpen(false);

  const importDiscoveredModels = async (input: {
    baseUrl: string;
    discoveredModelIds: string[];
    selectedModels: Array<{
      modelId: string;
      category: CustomModelKind;
      displayName?: string;
    }>;
  }) => {
    if (!providerDraft) return;
    const draft = sanitizeProviderProfile(providerDraft);
    const apiKey = draft.apiKey || config.providerApiKeys[draft.id] || "";
    const diagnostic = validateProviderProfileDraft(
      { ...draft, baseUrl: input.baseUrl },
      apiKey,
    );
    if (diagnostic) throw new Error(diagnostic.message);

    const duplicate = config.providerProfiles.find(
      (candidate) =>
        candidate.id !== draft.id &&
        candidate.name.trim().toLocaleLowerCase() ===
          draft.name.trim().toLocaleLowerCase(),
    );
    if (duplicate) throw new Error("服务商名称已存在，请使用另一个名称");

    providerDraftRevision.current += 1;
    const discoveredAt = Date.now();
    const profile: ProviderProfileConfig = {
      id: draft.id,
      name: draft.name,
      protocol: draft.protocol,
      authMode: draft.authMode,
      baseUrl: input.baseUrl,
      enabled: draft.enabled,
      ...(draft.protocol === "custom-http-image-v1" && draft.customManifestId
        ? { customManifestId: draft.customManifestId }
        : {}),
      imageRequestMode:
        draft.protocol === "openai-compatible" ||
        draft.protocol === "custom-http-image-v1"
          ? draft.imageRequestMode
          : "sync",
      imageResponseFormat: draft.imageResponseFormat,
      createdAt: draft.createdAt,
      updatedAt: draft.updatedAt,
      lastDiscoveryAt: discoveredAt,
    };
    await saveProviderDiscoveryImport({
      profile,
      apiKey,
      discoveredModelIds: input.discoveredModelIds,
      selectedModels: input.selectedModels,
      discoveredAt,
    });
    setSelectedProviderId(profile.id);
    setModelSearch("");
    setModelFilter("all");
    setProviderDraft({ ...toDraftProviderProfile(profile), apiKey: "" });
    setIsApiKeyEditing(false);
    setIsProviderDirty(false);
    setProviderSaveStatus({ state: "saved", message: "已自动保存" });
    notify({
      title: `服务商已保存，新增 ${input.selectedModels.length} 个模型`,
      tone: "success",
    });
  };

  const discoveryDraft = providerDraft
    ? {
        ...providerDraft,
        apiKey: isApiKeyEditing
          ? providerDraft.apiKey
          : providerDraft.apiKey || savedProviderApiKey,
      }
    : null;

  const saveExistingModelDraft = useCallback(
    async (draftToSave: DraftModelCard, revision: number) => {
      if (!draftToSave.providerProfileId) return;

      const draft = sanitizeDraftModel(draftToSave);
      const message = getModelDraftValidationMessage(draft);
      if (message) {
        if (modelDraftRevision.current === revision) {
          setModelSaveStatus({ state: "error", message });
        }
        return;
      }

      const now = Date.now();
      const entry: ModelEntry = {
        ...draft,
        createdAt:
          config.modelEntries.find((candidate) => candidate.id === draft.id)
            ?.createdAt ?? now,
        updatedAt: now,
      };
      saveCustomModel(entry);
      try {
        await persistLocalVault();
      } catch {
        if (modelDraftRevision.current === revision) {
          setModelSaveStatus({
            state: "error",
            message: "自动保存失败，请重试",
          });
        }
        return;
      }

      if (modelDraftRevision.current !== revision) return;
      const savedDraft = toDraftModel(entry);
      modelDraftRef.current = savedDraft;
      modelDirtyRef.current = false;
      setModelDraft(savedDraft);
      setIsModelDirty(false);
      setModelSaveStatus({ state: "saved", message: "已自动保存" });
    },
    [config.modelEntries, persistLocalVault, saveCustomModel],
  );

  useEffect(() => {
    if (
      !isModelEditorOpen ||
      !isModelDirty ||
      !modelDraft ||
      creatingModel ||
      modelSaveStatus.state === "error" ||
      modelSaveStatus.state === "saving"
    )
      return;

    const revision = modelDraftRevision.current;
    const timer = window.setTimeout(() => {
      setModelSaveStatus({ state: "saving", message: "正在自动保存" });
      void saveExistingModelDraft(modelDraft, revision);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [
    creatingModel,
    isModelDirty,
    isModelEditorOpen,
    modelDraft,
    modelSaveStatus.state,
    saveExistingModelDraft,
  ]);

  const closeModelEditor = useCallback(() => {
    const currentDraft = modelDraftRef.current;
    if (
      currentDraft &&
      modelDirtyRef.current &&
      !creatingModel &&
      modelSaveStatus.state !== "saving"
    ) {
      setModelSaveStatus({ state: "saving", message: "正在自动保存" });
      void saveExistingModelDraft(currentDraft, modelDraftRevision.current);
    }
    setIsModelEditorOpen(false);
  }, [creatingModel, modelSaveStatus.state, saveExistingModelDraft]);

  const updateModelFields = (patch: Partial<DraftModelCard>) => {
    if (!modelDraft) return;
    const next = { ...modelDraft, ...patch };
    setModelDraft(next);
    modelDraftRef.current = next;
    setModelSaveStatus({ state: "idle" });
    if (!creatingModel) {
      modelDraftRevision.current += 1;
      modelDirtyRef.current = true;
      setIsModelDirty(true);
    }
  };
  const copyModelId = async () => {
    if (!modelDraft?.modelId) return;
    try {
      await copyTextToClipboard(modelDraft.modelId);
      setModelCopyState("copied");
      window.setTimeout(() => setModelCopyState("idle"), 1600);
    } catch {
      notify({ title: "复制模型 ID 失败", tone: "error" });
    }
  };

  const createManualModel = async () => {
    if (!modelDraft || !selectedProviderId) return;
    const draft = sanitizeDraftModel({
      ...modelDraft,
      providerProfileId: selectedProviderId,
      status: "available",
    });
    const message = getModelDraftValidationMessage(draft);
    if (message) {
      setModelSaveStatus({ state: "error", message });
      return;
    }
    setModelSaveStatus({ state: "saving", message: "正在保存…" });
    try {
      if (!isSavedProviderDraft && providerDraft) {
        await saveProvider(providerDraft, providerDraftRevision.current);
        if (
          !useSettingsStore
            .getState()
            .config.providerProfiles.some(
              (profile) => profile.id === selectedProviderId,
            )
        ) {
          setModelSaveStatus({
            state: "error",
            message: "请先完成服务商连接配置。",
          });
          return;
        }
      }
      const now = Date.now();
      saveCustomModel({ ...draft, createdAt: now, updatedAt: now });
      await persistLocalVault();
    } catch {
      setModelSaveStatus({
        state: "error",
        message: "保存失败，请检查本机存储。",
      });
      return;
    }
    setModelSaveStatus({ state: "saved" });
    setModelSearch("");
    setModelFilter(draft.category);

    setModelDraft(null);
    modelDraftRef.current = null;
    setIsModelEditorOpen(false);
    notify({ title: "模型已保存到本机", tone: "success" });
  };

  const removeProvider = async () => {
    if (!providerDraft || !isSavedProviderDraft) return;
    if (activeProviderPreset) return;
    providerDraftRevision.current += 1;
    deleteProviderProfile(providerDraft.id);
    await persistLocalVault().catch(() => undefined);
    setModelSearch("");
    setModelFilter("all");
    setProviderDraft(null);
    setSelectedProviderId(null);
    setModelDraft(null);

    setIsModelEditorOpen(false);
    setIsProviderDirty(false);
    setProviderSaveStatus({ state: "idle" });
  };

  const removeModel = async (entry: ModelEntry) => {
    deleteCustomModel(entry.id);
    await persistLocalVault().catch(() => undefined);
    setIsModelEditorOpen(false);
  };

  return (
    <>
      <div className="flex h-full min-h-0 flex-col">
        <div className="sc-provider-grid">
          <aside className="sc-providers">
            <div className="p-2">
              <SettingsSearch
                label="搜索服务商"
                value={providerSearch}
                onChange={setProviderSearch}
              />
            </div>
            <div className="sc-provider-list">
              {providerSearch && !filteredProviderProfiles.length && (
                <p className="p-2 text-xs text-[var(--text-muted)]">
                  未找到服务商
                </p>
              )}
              {filteredProviderProfiles.map((profile) => {
                const active = selectedProviderId === profile.id;
                return (
                  <button
                    key={profile.id}
                    aria-pressed={active}
                    type="button"
                    onClick={() => selectProvider(profile.id)}
                    className={cx(
                      "w-full rounded-[7px] border px-3 py-2.5 text-left text-xs transition",
                      active
                        ? "border-transparent bg-[var(--accent-violet-soft)] text-[var(--sc-highlight)]"
                        : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--control-bg)]",
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={`sc-dot ${profile.enabled ? "" : "is-off"}`}
                        aria-label={profile.enabled ? "已启用" : "已停用"}
                      />
                      <span className="truncate font-medium">
                        {profile.name}
                      </span>
                    </span>
                    <span className="mt-1 block truncate pl-3.5 text-[11px] text-[var(--text-muted)]">
                      {protocolLabels[profile.protocol]} ·{" "}
                      {
                        config.modelEntries.filter(
                          (model) => model.providerProfileId === profile.id,
                        ).length
                      }{" "}
                      个模型
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="p-2">
              <button
                type="button"
                onClick={() => setProviderPickerOpen(true)}
                className="sc-button w-full"
              >
                <Plus className="h-3.5 w-3.5" />
                添加服务商
              </button>
            </div>
          </aside>
          <section
            className="project-manager-scrollbar sc-provider-detail"
            key={selectedProviderId}
          >
            {providerDraft ? (
              <div className="mx-auto max-w-3xl">
                <div className="flex items-center justify-between gap-3 pb-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3
                        className="truncate text-base font-semibold"
                        title={providerDraft.name}
                      >
                        {providerDraft.name.trim() || "未命名服务商"}
                      </h3>
                      {activeProviderPreset && (
                        <span className="sc-tag" data-tone="neutral">
                          内置
                        </span>
                      )}
                    </div>
                    <p className="sc-hint">
                      {protocolLabels[providerDraft.protocol]} ·
                      密钥仅保存在当前浏览器
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {isSavedProviderDraft && !activeProviderPreset && (
                      <button
                        type="button"
                        onClick={() => setRemoval("provider")}
                        title="删除服务商"
                        aria-label="删除服务商"
                        className="sc-icon"
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                    <CanvasSettingsSwitch
                      checked={providerDraft.enabled}
                      label={
                        providerDraft.enabled ? "停用此服务商" : "启用此服务商"
                      }
                      onChange={() =>
                        updateProviderDraft((draft) => ({
                          ...draft,
                          enabled: !draft.enabled,
                        }))
                      }
                    />
                  </div>
                </div>
                {providerSaveStatus.message && (
                  <p
                    role="status"
                    className={
                      providerSaveStatus.state === "error"
                        ? "sc-error pb-2"
                        : "sc-hint pb-2"
                    }
                  >
                    {providerSaveStatus.message}
                  </p>
                )}
                <ConnectionFields
                  configured={
                    isSavedProviderDraft &&
                    (providerDraft.authMode === "none" || !!savedProviderApiKey)
                  }
                >
                  {!activeProviderPreset && (
                    <label className="block space-y-1 text-xs text-[var(--text-secondary)]">
                      <span className="block leading-4">显示名称</span>
                      <input
                        name="provider-display-name"
                        className="sc-input w-full"
                        value={providerDraft.name}
                        readOnly={Boolean(activeProviderPreset)}
                        onFocus={() => focusProviderField("name")}
                        onBlur={() => setProviderFocusedField(null)}
                        onChange={(event) =>
                          updateProviderDraft((draft) => ({
                            ...draft,
                            name: event.target.value,
                          }))
                        }
                      />
                    </label>
                  )}
                  <label className="block space-y-1 text-xs text-[var(--text-secondary)]">
                    <span className="flex items-center gap-1.5 leading-4">
                      <Link2 className="h-3.5 w-3.5" />
                      Base URL
                    </span>
                    <input
                      type="url"
                      name="provider-base-url"
                      className="sc-input w-full"
                      value={providerDraft.baseUrl}
                      readOnly={Boolean(activeProviderPreset)}
                      onFocus={() => focusProviderField("baseUrl")}
                      onBlur={() => setProviderFocusedField(null)}
                      onChange={(event) =>
                        updateProviderDraft((draft) => ({
                          ...draft,
                          baseUrl: event.target.value,
                        }))
                      }
                      autoComplete="url"
                      spellCheck={false}
                      placeholder={
                        providerDraft.protocol === "custom-http-image-v1"
                          ? "例如 https://your-gateway.example.com"
                          : "例如 https://api.openai.com/v1"
                      }
                    />
                  </label>
                  <label className="block space-y-1 text-xs text-[var(--text-secondary)]">
                    <span className="flex flex-wrap items-center justify-between gap-2 leading-4">
                      <span className="flex items-center gap-1.5">
                        <KeyRound className="h-3.5 w-3.5" />
                        API Key
                      </span>
                      {activeProviderPreset ? (
                        <span className="flex shrink-0 items-center gap-2.5">
                          <a
                            href={activeProviderPreset.apiKeyUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[var(--sc-highlight)] hover:underline"
                          >
                            创建 API Key
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          <a
                            href={activeProviderPreset.docsUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[var(--sc-highlight)] hover:underline"
                          >
                            接口文档
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </span>
                      ) : null}
                    </span>
                    <span className="relative block">
                      <input
                        type={showApiKey ? "text" : "password"}
                        name="provider-api-key"
                        data-1p-ignore="true"
                        data-lpignore="true"
                        className="sc-input w-full"
                        style={{ paddingRight: 40 }}
                        value={apiKeyDisplayValue}
                        onFocus={() => {
                          focusProviderField("apiKey");
                          if (isApiKeyEditing || !savedProviderApiKey) return;
                          setProviderDraft((current) =>
                            current
                              ? { ...current, apiKey: savedProviderApiKey }
                              : current,
                          );
                          setIsApiKeyEditing(true);
                        }}
                        onBlur={() => setProviderFocusedField(null)}
                        onChange={(event) =>
                          updateProviderDraft((draft) => ({
                            ...draft,
                            apiKey: event.target.value,
                          }))
                        }
                        autoComplete="new-password"
                        placeholder="输入 API Key"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((value) => !value)}
                        className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center text-[var(--text-muted)]"
                        aria-label={
                          showApiKey ? "隐藏 API Key" : "显示 API Key"
                        }
                      >
                        {showApiKey ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </span>
                  </label>
                  {discoveryDraft &&
                    providerDraft.protocol !== "custom-http-image-v1" && (
                      <ProviderConnectionTest draft={discoveryDraft} />
                    )}
                  {providerDraft.protocol !== "dashscope" && (
                    <details className="sc-advanced">
                      <summary>
                        高级协议配置 <ChevronDown size={14} />
                      </summary>
                      {providerDraft.protocol === "openai-compatible" ? (
                        <>
                          <label className="block space-y-1 text-xs text-[var(--text-secondary)]">
                            <span className="block leading-4">
                              图片请求模式
                            </span>
                            <SettingsSelect
                              ariaLabel="图片请求模式"
                              value={providerDraft.imageRequestMode}
                              onChange={(value) =>
                                updateProviderDraft((draft) => ({
                                  ...draft,
                                  imageRequestMode: value as "sync" | "async",
                                }))
                              }
                              options={[
                                { value: "sync", label: "同步返回图片" },
                                { value: "async", label: "异步提交并轮询" },
                              ]}
                            />
                            <span className="block text-xs leading-4 text-[var(--text-muted)]">
                              服务商返回 task_id 后，使用 /v1/tasks/
                              {"{task_id}"} 轮询结果。
                            </span>
                          </label>
                          <label className="block space-y-1 text-xs text-[var(--text-secondary)]">
                            <span className="block leading-4">
                              图片结果格式
                            </span>
                            <SettingsSelect
                              ariaLabel="图片结果格式"
                              value={providerDraft.imageResponseFormat ?? "url"}
                              onChange={(value) =>
                                updateProviderDraft((draft) => ({
                                  ...draft,
                                  imageResponseFormat: value as
                                    "url" | "b64_json",
                                }))
                              }
                              options={[
                                { value: "url", label: "URL（下载地址）" },
                                {
                                  value: "b64_json",
                                  label: "Base64 JSON（直接返回图片）",
                                },
                              ]}
                            />
                          </label>
                        </>
                      ) : null}
                      {providerDraft.protocol === "custom-http-image-v1" ? (
                        <>
                          <p className="text-xs leading-5 text-[var(--text-muted)]">
                            请勿将 API Key 粘贴到 Manifest 中。
                          </p>
                          <label className="block space-y-1 text-xs text-[var(--text-secondary)]">
                            <span className="block leading-4">鉴权方式</span>
                            <SettingsSelect
                              ariaLabel="鉴权方式"
                              value={providerDraft.authMode}
                              onChange={(value) =>
                                updateProviderDraft((draft) => ({
                                  ...draft,
                                  authMode: value as ProviderAuthMode,
                                }))
                              }
                              options={[
                                { value: "bearer", label: "Bearer" },
                                { value: "x-api-key", label: "X-API-Key" },
                                { value: "api-key", label: "API-Key" },
                                { value: "none", label: "无需鉴权" },
                              ]}
                            />
                          </label>
                          <section className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-medium text-[var(--text-primary)]">
                                自定义 Manifest
                              </span>
                              <div className="flex items-center gap-1">
                                <input
                                  ref={manifestFileRef}
                                  type="file"
                                  accept="application/json,.json"
                                  className="hidden"
                                  onChange={(event) => {
                                    const file = event.target.files?.[0];
                                    event.currentTarget.value = "";
                                    if (file) void importManifestFile(file);
                                  }}
                                />
                                <button
                                  type="button"
                                  title="导入 JSON"
                                  aria-label="导入 JSON"
                                  onClick={() =>
                                    manifestFileRef.current?.click()
                                  }
                                  className={`${themeClasses.iconButton} h-7 w-7 rounded-[6px]`}
                                >
                                  <FileUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="导出（不含密钥）"
                                  aria-label="导出（不含密钥）"
                                  onClick={exportManifest}
                                  className={`${themeClasses.iconButton} h-7 w-7 rounded-[6px]`}
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="复制 LLM 提示词"
                                  aria-label="复制 LLM 提示词"
                                  onClick={() => {
                                    void copyTextToClipboard(
                                      CUSTOM_IMAGE_PROVIDER_LLM_PROMPT,
                                    )
                                      .then(() =>
                                        notify({
                                          title: "已复制 LLM 提示词",
                                          tone: "success",
                                        }),
                                      )
                                      .catch(() =>
                                        notify({
                                          title: "复制失败，请重试",
                                          tone: "error",
                                        }),
                                      );
                                  }}
                                  className={`${themeClasses.iconButton} h-7 w-7 rounded-[6px]`}
                                >
                                  <Clipboard className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                            <p className="text-xs leading-4 text-[var(--text-muted)]">
                              将服务商接口文档转换成 JSON
                              后粘贴到这里，点击“验证并保存”后生效。
                            </p>
                            <p className="text-xs leading-4 text-[var(--text-muted)]">
                              常见 OpenAI 格式请在请求 body 映射{" "}
                              <code>$params.size</code>
                              。如果服务商使用独立字段，再映射
                              <code>$params.resolution</code>、
                              <code>$params.width</code> 和
                              <code>$params.height</code>。
                            </p>
                            <p className="text-xs text-[var(--text-muted)]">
                              执行模式 ·
                              {activeCustomManifest
                                ? activeCustomManifest.executionMode ===
                                  "polling"
                                  ? "异步轮询"
                                  : "同步"
                                : "未配置"}
                            </p>
                            <textarea
                              aria-label="自定义 Manifest JSON"
                              className="project-manager-scrollbar h-56 max-h-[45vh] min-h-40 w-full resize-none overflow-auto rounded-[10px] border border-[var(--border-subtle)] bg-[var(--control-bg)] px-4 py-3 font-mono text-[11px] leading-5 text-[var(--text-primary)] shadow-[inset_0_1px_0_rgba(255,255,255,0.025)] outline-none transition-[border-color,background-color,box-shadow] focus:border-violet-400/60 focus:bg-[var(--control-bg-hover)] focus:shadow-[0_0_0_3px_rgba(139,92,246,0.1),inset_0_1px_0_rgba(255,255,255,0.035)]"
                              value={manifestText}
                              onChange={(event) => {
                                setManifestText(event.target.value);
                                setManifestStatus(null);
                              }}
                              spellCheck={false}
                            />
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span
                                role={
                                  manifestStatus?.includes("失败")
                                    ? "alert"
                                    : "status"
                                }
                                aria-live="polite"
                                className={cx(
                                  "text-xs",
                                  manifestStatus?.includes("失败")
                                    ? "text-red-300"
                                    : themeClasses.textMuted,
                                )}
                              >
                                {manifestStatus ||
                                  "Manifest 仅在验证并保存后生效"}
                              </span>
                              <button
                                type="button"
                                onClick={() => void validateAndSaveManifest()}
                                className="sc-button sc-primary"
                              >
                                <FileJson className="mr-1.5 inline h-3.5 w-3.5" />
                                验证并保存
                              </button>
                            </div>
                          </section>
                        </>
                      ) : null}
                    </details>
                  )}
                </ConnectionFields>
                <section className="space-y-3 pt-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="sc-label">模型库</h3>
                    <div
                      role="group"
                      aria-label="模型导入方式"
                      className="flex items-center gap-2"
                    >
                      <button
                        type="button"
                        className="sc-button"
                        onClick={() => setImportDialogOpen(true)}
                      >
                        <RefreshCw size={14} />
                        获取模型列表
                      </button>
                      <button
                        type="button"
                        className="sc-button sc-primary"
                        onClick={createModel}
                        aria-label="手工添加模型"
                      >
                        <Plus size={15} />
                        手工添加
                      </button>
                    </div>
                  </div>
                  <div className="sc-library-toolbar">
                    <div
                      className="sc-choice"
                      role="group"
                      aria-label="模型类型筛选"
                    >
                      <button
                        type="button"
                        aria-pressed={modelFilter === "all"}
                        onClick={() => setModelFilter("all")}
                      >
                        全部 {matchedModels.length}
                      </button>
                      {MODEL_TABS.filter(
                        (tab) =>
                          providerDraft.protocol !== "custom-http-image-v1" ||
                          tab.id === "image",
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          aria-pressed={modelFilter === tab.id}
                          onClick={() => setModelFilter(tab.id)}
                        >
                          {tab.label}{" "}
                          {
                            matchedModels.filter(
                              (entry) => entry.category === tab.id,
                            ).length
                          }
                        </button>
                      ))}
                    </div>
                    {!!providerModelEntries.length && (
                      <SettingsSearch
                        label="搜索名称或模型 ID"
                        value={modelSearch}
                        onChange={setModelSearch}
                      />
                    )}
                  </div>
                  {!filteredModels.length && (
                    <SettingsEmpty>
                      {modelSearch
                        ? "没有匹配的模型"
                        : providerModelEntries.length
                          ? "此分类下还没有模型"
                          : "尚未添加模型，可从服务商获取列表或手工添加。"}
                    </SettingsEmpty>
                  )}
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {filteredModels.map((entry) => {
                      const name = entry.displayName || entry.modelId;
                      return (
                        <div className="sc-model" key={entry.id}>
                          <button
                            className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left"
                            type="button"
                            onClick={() => openModelEditor(entry.id)}
                            aria-label={`设置模型 ${name}`}
                          >
                            <span className="flex size-7 shrink-0 items-center justify-center">
                              <ModelOptionIcon model={entry} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span
                                className="block truncate font-medium"
                                title={name}
                              >
                                {name}
                              </span>
                              {name !== entry.modelId && (
                                <span
                                  title={entry.modelId}
                                  className="sc-hint block truncate"
                                >
                                  {entry.modelId}
                                </span>
                              )}
                            </span>
                            {entry.status === "missing" ? (
                              <span className="sc-tag" data-tone="warn">
                                上游缺失
                              </span>
                            ) : !entry.enabled ? (
                              <span className="sc-tag" data-tone="neutral">
                                已停用
                              </span>
                            ) : (
                              <span className="text-xs text-[var(--text-muted)]">
                                {getKindLabel(entry.category)}
                              </span>
                            )}
                            <Settings2
                              size={15}
                              className="text-[var(--text-muted)]"
                            />
                          </button>
                          <button
                            className="sc-icon"
                            type="button"
                            aria-label={`移除模型 ${name}`}
                            title="移除模型"
                            onClick={() => setRemoval(entry)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            ) : null}
            {!providerDraft ? (
              <div
                className={`flex h-full min-h-40 items-center justify-center text-center text-xs ${themeClasses.textMuted}`}
              >
                点击「添加服务商」配置自己的接口
              </div>
            ) : null}
          </section>
        </div>
      </div>
      <ProviderModelImportDialog
        open={importDialogOpen}
        draft={discoveryDraft}
        existingEntries={config.modelEntries}
        onClose={closeImportDialog}
        onAddModel={importDiscoveredModels}
      />

      {providerPickerOpen && (
        <ProviderCreateDialog
          onClose={() => setProviderPickerOpen(false)}
          onCreate={createProvider}
        />
      )}
      {providerDraft && modelDraft && isModelEditorOpen && (
        <ModelEditorDialog
          model={modelDraft}
          provider={providerDraft}
          status={modelSaveStatus}
          creating={creatingModel}
          copied={modelCopyState === "copied"}
          onCopy={() => void copyModelId()}
          onClose={closeModelEditor}
          onCreate={() => void createManualModel()}
          update={updateModelFields}
        />
      )}
      {removal && (
        <SettingsConfirm
          title={removal === "provider" ? "删除服务商" : "移除模型"}
          action={removal === "provider" ? "删除" : "移除"}
          danger
          onClose={() => setRemoval(null)}
          onConfirm={() => {
            if (removal === "provider") void removeProvider();
            else void removeModel(removal);
            setRemoval(null);
          }}
        >
          {removal === "provider"
            ? "该服务商的 API Key、模型和自定义协议配置会从本机删除。项目节点会保留，需要重新选择模型。"
            : `确认从本机移除「${removal.displayName || removal.modelId}」？已绑定的节点需要重新选择模型。`}
        </SettingsConfirm>
      )}
    </>
  );
}
