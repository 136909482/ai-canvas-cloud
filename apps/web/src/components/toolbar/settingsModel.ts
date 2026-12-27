import {
  Activity,
  History,
  HardDrive,
  ImageIcon,
  Layers3,
  MessageSquare,
  MonitorCheck,
  Palette,
  Send,
  SlidersHorizontal,
  UserRound,
  Video,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { SettingsCategoryId } from "@/store/useSettingsDialogStore";
import type {
  CanvasPerformanceMode,
  CustomModelKind,
  EdgeStyle,
  ModelEntry,
  ModelTestStatus,
  ProviderProfileConfig,
  ThemeMode,
} from "@/types";

export type DraftModelCard = Omit<ModelEntry, "createdAt" | "updatedAt">;
export interface DraftProviderProfile extends ProviderProfileConfig {
  apiKey: string;
  testStatus: ModelTestStatus;
  testMessage: string;
  lastTestedAt: number | null;
}

export const UI_TEXT = {
  addImageNode: "图像节点",
  settingsTitle: "设置",
  settingsHint: "模型、存储、画布与任务队列的统一配置入口。",
  addModel: "添加模型",
  addProvider: "添加服务商",
  modelKind: "模型类型",
  modelId: "模型 ID",
  apiKey: "API Key",
  apiUrl: "API 请求地址",
  provider: "接口来源",
  providerProfile: "服务商接口",
  search: "搜索模型 ID",
  itemUnit: "项",
  save: "保存",
  saved: "已保存",
  unsaved: "未保存",
  close: "关闭",
  delete: "删除",
  deleteProvider: "\u5220\u9664\u670d\u52a1\u5546",
  deleteProviderConfirmTitle: "\u5220\u9664\u670d\u52a1\u5546\u63a5\u53e3",
  deleteProviderConfirmMessage:
    "\u8be5\u670d\u52a1\u5546\u7684 API Key\u3001\u6a21\u578b\u6761\u76ee\u548c\u81ea\u5b9a\u4e49\u534f\u8bae\u914d\u7f6e\u4f1a\u4ece\u672c\u8bbe\u5907\u5220\u9664\u3002\u9879\u76ee\u4e2d\u7684\u8282\u70b9\u4e0d\u4f1a\u88ab\u5220\u9664\uff0c\u4f46\u539f\u6765\u7ed1\u5b9a\u7684\u6a21\u578b\u9700\u8981\u91cd\u65b0\u9009\u62e9\u3002",
  setDefault: "设为默认模型",
  setActiveProvider: "设为当前接口",
  defaultBadge: "默认",
  emptyModelId: "请先填写模型 ID",
  emptyApiKey: "请先填写 API Key",
  emptyApiUrl: "请先填写 API 请求地址",
  emptyTab: "这个分类下还没有模型，点击左下角“添加模型”开始创建。",
  emptySearch: "没有匹配的模型。",
  emptySelection: "从左侧选择一个模型，或者先添加新模型。",
  fillHint: "模型 ID 在节点里使用；服务商接口在这里统一切换。",
  pendingApiUrl: "待填写 API 请求地址",
  providerAliyun: "阿里百炼 / DashScope",
  providerCompatible: "OpenAI Compatible",
  modelLibrary: "模型库",
  modelDetails: "模型详情",
  configCenter: "配置中心",
  currentKind: "当前分类",
} as const;

export const MODEL_NAME_LABEL = "显示名称";

export const API_URL_HELP_TEXT =
  "推荐填写站点根地址或 /v1。系统会按文生图 / 图生图 / 图像编辑自动选择接口后缀，也兼容完整接口地址。";

export const CANVAS_PERFORMANCE_OPTIONS: Array<{
  id: CanvasPerformanceMode;
  label: string;
  description: string;
}> = [
  {
    id: "quality",
    label: "\u9ad8\u8d28\u91cf",
    description: "\u5b8c\u6574\u663e\u793a\u548c\u52a8\u6548",
  },
  {
    id: "performance",
    label: "\u9ad8\u6027\u80fd",
    description: "\u8282\u70b9\u591a\u65f6\u66f4\u6d41\u7545",
  },
];

export const EDGE_STYLE_OPTIONS: Array<{
  id: EdgeStyle;
  label: string;
  description: string;
}> = [
  {
    id: "animated",
    label: "\u865a\u7ebf",
    description: "\u9759\u6001\u865a\u7ebf",
  },
  {
    id: "solid",
    label: "\u5b9e\u7ebf",
    description: "\u9759\u6001\u5b9e\u7ebf",
  },
  {
    id: "step",
    label: "\u76f4\u89d2\u6298\u7ebf",
    description: "\u9759\u6001 step \u6298\u7ebf",
  },
  {
    id: "smoothstep",
    label: "\u5706\u89d2\u6298\u7ebf",
    description: "\u9759\u6001 smoothstep \u6298\u7ebf",
  },
];

export const THEME_MODE_OPTIONS: Array<{ id: ThemeMode; label: string }> = [
  { id: "dark", label: "深色" },
  { id: "light", label: "浅色" },
  { id: "system", label: "跟随系统" },
];

export const AUTOSAVE_INTERVAL_OPTIONS = [
  { value: 15_000, label: "15 秒" },
  { value: 30_000, label: "30 秒" },
  { value: 60_000, label: "1 分钟" },
  { value: 120_000, label: "2 分钟" },
  { value: 300_000, label: "5 分钟" },
] as const;

export const MODEL_TABS: Array<{ id: CustomModelKind; label: string }> = [
  { id: "chat", label: "文本" },
  { id: "image", label: "图片" },
  { id: "video", label: "视频" },
];

export const MODEL_TAB_ICONS: Record<CustomModelKind, LucideIcon> = {
  chat: MessageSquare,
  image: ImageIcon,
  video: Video,
};

export const SETTINGS_CATEGORIES: Record<
  SettingsCategoryId,
  { label: string; Icon: LucideIcon }
> = {
  account: { label: "个人资料", Icon: UserRound },
  devices: { label: "设备管理", Icon: MonitorCheck },
  models: { label: "模型管理", Icon: SlidersHorizontal },
  credits: { label: "平台模型与积分", Icon: Zap },
  modelHealth: { label: "官方模型状态", Icon: Activity },
  canvas: { label: "画布管理", Icon: Layers3 },
  appearance: { label: "外观设置", Icon: Palette },
  storage: { label: "存储管理", Icon: HardDrive },
  tasks: { label: "任务记录", Icon: History },
  community: { label: "社区投稿", Icon: Send },
};

export const FIELD_INPUT_CLASS =
  "h-8.5 w-full rounded-[9px] border border-[var(--border-subtle)] bg-[var(--control-bg)] px-3 text-[13px] text-[var(--text-primary)] transition placeholder:text-[var(--text-muted)] focus:border-violet-400/60 focus:bg-[var(--control-bg-hover)] focus:outline-none";

export const FIELD_SELECT_CLASS = `${FIELD_INPUT_CLASS} [&_option]:bg-[var(--panel-bg-strong)] [&_option]:text-[var(--text-primary)]`;

export const READONLY_FIELD_CLASS =
  "rounded-[9px] border border-[color-mix(in_srgb,var(--border-subtle)_72%,transparent)] bg-[color-mix(in_srgb,var(--panel-bg-strong)_78%,var(--control-bg)_22%)] px-3 py-2 text-[13px] text-[var(--text-secondary)]";

export const SWITCH_OPTION_CLASS =
  "inline-flex items-center justify-center rounded-[7px] text-[11px] font-medium transition";

export const MODEL_SETTINGS_PANEL_CLASS =
  "relative overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--control-bg)]";

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

export function createEmptyDraft(kind: CustomModelKind): DraftModelCard {
  return {
    id: crypto.randomUUID(),
    modelId: "",
    displayName: "",
    category: kind,
    providerProfileId: null,
    source: "manual",
    status: "unbound",
    enabled: true,
  };
}

export function toDraftModel(model: ModelEntry): DraftModelCard {
  return {
    id: model.id,
    providerProfileId: model.providerProfileId,
    modelId: model.modelId,
    displayName: model.displayName,
    category: model.category,
    source: model.source,
    status: model.status,
    enabled: model.enabled,
    ...(model.imageApiProtocol
      ? { imageApiProtocol: model.imageApiProtocol }
      : {}),
    ...(model.lastSeenAt ? { lastSeenAt: model.lastSeenAt } : {}),
    ...(typeof model.supportsVision === "boolean"
      ? { supportsVision: model.supportsVision }
      : {}),
    ...(model.contextCharacters
      ? { contextCharacters: model.contextCharacters }
      : {}),
    ...(model.maxOutputTokens
      ? { maxOutputTokens: model.maxOutputTokens }
      : {}),
  };
}

export function createEmptyProviderDraft(
  category: CustomModelKind,
): DraftProviderProfile {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    name: `New ${category} Provider`,
    apiKey: "",
    protocol: "openai-compatible",
    authMode: "bearer",
    baseUrl: "",
    imageRequestMode: "sync",
    imageResponseFormat: "url",
    enabled: true,
    createdAt: now,
    updatedAt: now,
    testStatus: "idle",
    testMessage: "",
    lastTestedAt: null,
  };
}

export function toDraftProviderProfile(
  profile: ProviderProfileConfig,
): DraftProviderProfile {
  return {
    ...profile,
    apiKey: "",
    testStatus: "idle",
    testMessage: "",
    lastTestedAt: null,
  };
}

export function formatTimestamp(value: number | null) {
  if (!value) {
    return "";
  }

  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

export function getKindLabel(kind: CustomModelKind) {
  return MODEL_TABS.find((tab) => tab.id === kind)?.label ?? kind;
}

export function sanitizeDraftModel(model: DraftModelCard): DraftModelCard {
  const displayName = model.displayName.trim();
  const modelId = model.modelId.trim();

  return {
    ...model,
    displayName: displayName || modelId || "New Model",
    modelId,
  };
}

export function sanitizeProviderProfile(
  profile: DraftProviderProfile,
): DraftProviderProfile {
  const baseUrl = profile.baseUrl.trim();

  return {
    ...profile,
    name: profile.name.trim() || UI_TEXT.providerCompatible,
    apiKey: profile.apiKey.trim(),
    baseUrl,
    authMode:
      profile.protocol === "custom-http-image-v1" ? profile.authMode : "bearer",
    imageRequestMode:
      profile.protocol === "openai-compatible" ||
      profile.protocol === "custom-http-image-v1"
        ? profile.imageRequestMode
        : "sync",
  };
}

export function getProviderLabel(
  profile: Pick<DraftProviderProfile, "baseUrl" | "protocol">,
) {
  if (!profile.baseUrl.trim()) {
    return "";
  }
  if (profile.protocol === "dashscope") return UI_TEXT.providerAliyun;
  if (profile.protocol === "custom-http-image-v1") return "自定义服务商";
  return UI_TEXT.providerCompatible;
}

export function getStatusTone(status: ModelTestStatus, active: boolean) {
  if (status === "success") {
    return "bg-emerald-400";
  }
  if (status === "error") {
    return "bg-red-400";
  }
  if (status === "testing") {
    return "bg-amber-300";
  }
  return active ? "bg-violet-300" : "bg-[var(--text-muted)]";
}
