import {
  isGeminiImageModel,
  isGptImageModelId,
  resolveImageApiProtocol,
  type ImageApiProtocol,
  type ImageApiProtocolSetting,
} from "./imageProtocol.js";

export type OfficialImageResolution = "1K" | "2K" | "4K";
export type OfficialModelStatus = "active" | "disabled";
export type OfficialProviderProtocol = "openai-compatible" | "dashscope";
export type OfficialImageParameterTemplate =
  "generic" | "gpt-image" | "nano-banana";
export type OfficialImageParameterTemplateSetting =
  "auto" | OfficialImageParameterTemplate;

export const OFFICIAL_IMAGE_TEMPLATE_LABELS = {
  auto: "自动识别",
  generic: "通用图片",
  "gpt-image": "GPT Image",
  "nano-banana": "Google Nano Banana",
} as const;

export function resolveOfficialImageParameterTemplate(
  setting: OfficialImageParameterTemplateSetting | undefined,
  modelId: string,
  protocol: ImageApiProtocolSetting = "openai-images",
): OfficialImageParameterTemplate {
  // Only Images supports the GPT quality and background controls.
  if (resolveImageApiProtocol(modelId, protocol) !== "openai-images") {
    if (setting === "generic" || setting === "nano-banana") return setting;
    return isGeminiImageModel(modelId) ? "nano-banana" : "generic";
  }
  if (setting && setting !== "auto") return setting;
  const normalized = modelId.trim().toLowerCase();
  if (isGptImageModelId(normalized)) return "gpt-image";
  if (isGeminiImageModel(normalized)) return "nano-banana";
  return "generic";
}

export interface OfficialGenerationPreferences {
  platformEnabled: boolean;
  userEnabled: boolean;
  effectiveEnabled: boolean;
}

export interface UpdateOfficialGenerationPreferencesRequest {
  enabled: boolean;
}

export interface OfficialModelPrices {
  "1K": number | null;
  "2K": number | null;
  "4K": number | null;
}

export interface OfficialModelSummary {
  id: string;
  name: string;
  parameterTemplate?: OfficialImageParameterTemplate;
  optionsByResolution?: Partial<
    Record<
      keyof OfficialModelPrices,
      { qualityAndBackground: boolean; mask: boolean }
    >
  >;
  capabilities: {
    generate: boolean;
    edit: boolean;
    references: boolean;
  };
  prices: OfficialModelPrices;
}

export interface OfficialModelsResponse {
  preferences: OfficialGenerationPreferences;
  models: OfficialModelSummary[];
}

export interface OfficialModelHealth {
  id: string;
  name: string;
  /** Percent of successful terminal requests. Null means no observations. */
  successRate: number | null;
  /** 24 consecutive one-hour periods ending at asOf, oldest first. */
  hours: (number | null)[];
}

export interface OfficialModelHealthResponse {
  asOf: string;
  models: OfficialModelHealth[];
}

export type CreditLedgerEntryType =
  | "signup_bonus"
  | "redemption"
  | "admin_adjustment"
  | "generation_reserve"
  | "generation_capture"
  | "generation_release";

export interface CreditBalance {
  available: number;
  reserved: number;
  updatedAt: string;
}

export interface CreditLedgerEntry {
  id: string;
  type: CreditLedgerEntryType;
  availableDelta: number;
  reservedDelta: number;
  availableBalance: number;
  reservedBalance: number;
  referenceType: string | null;
  referenceId: string | null;
  note: string | null;
  createdAt: string;
}

export interface CreditLedgerPage {
  items: CreditLedgerEntry[];
  nextCursor: string | null;
}

export interface RedeemCreditCodeRequest {
  code: string;
  idempotencyKey: string;
}

export interface RedeemCreditCodeResponse {
  credited: number;
  balance: CreditBalance;
}

export type OfficialImageOperation = "generate" | "edit";
export type OfficialGenerationTaskStatus =
  "queued" | "running" | "succeeded" | "failed" | "canceled";

export interface CreateOfficialImageTaskRequest {
  projectId: string;
  clientTaskId: string;
  idempotencyKey: string;
  modelId: string;
  resolution: OfficialImageResolution;
  operationType: OfficialImageOperation;
  prompt: string;
  negativePrompt?: string | null;
  ratio: string;
  quality?: "auto" | "low" | "medium" | "high";
  background?: "auto" | "opaque" | "transparent";
  inputAssetIds?: string[];
  editAssetId?: string | null;
  maskAssetId?: string | null;
}

export interface OfficialGenerationTask {
  id: string;
  clientTaskId: string;
  projectId: string;
  modelId: string;
  modelName: string;
  resolution: OfficialImageResolution;
  price: number;
  operationType: OfficialImageOperation;
  status: OfficialGenerationTaskStatus;
  failureCategory: string | null;
  resultAssetId: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface OfficialGenerationTaskResponse {
  task: OfficialGenerationTask;
  balance: CreditBalance;
}

export interface OfficialGenerationTaskPage {
  items: OfficialGenerationTask[];
  nextCursor: string | null;
}

export interface AdminOfficialProviderSummary {
  id: string;
  displayName: string;
  protocol: OfficialProviderProtocol;
  baseUrl: string;
  status: "active" | "disabled";
  imageModelCount: number;
  chatModelCount: number;
  linkedChatModels: { id: string; name: string }[];
  credentialsConfigured: boolean;
  createdAt: string;
}

export type AdminDeleteOfficialModelRequest =
  | { providerRevisionId: string; kind: "image"; expectedUpdatedAt: string }
  | { providerRevisionId: string; kind: "chat" };

export interface AdminCreateOfficialProviderRequest {
  displayName: string;
  protocol: OfficialProviderProtocol;
  baseUrl: string;
  apiKey: string;
}

export type AdminUpdateOfficialProviderRequest = Omit<
  AdminCreateOfficialProviderRequest,
  "apiKey"
> & { apiKey?: string };

export interface AdminOfficialProviderModelOption {
  id: string;
  name: string | null;
}

export interface AdminImageChannel {
  providerRevisionId: string;
  upstreamModelId: string;
  imageApiProtocol: ImageApiProtocolSetting;
  parameterTemplate: OfficialImageParameterTemplateSetting;
  enabled: boolean;
}

export interface AdminImageAttempt {
  priority: number;
  providerName: string;
  imageApiProtocol: ImageApiProtocol;
  status: "running" | "failed" | "succeeded" | "skipped";
  startedAt: string;
  completedAt: string | null;
  httpStatus: number | null;
  reason: string | null;
}

export interface AdminImageTaskLog extends Pick<
  OfficialGenerationTask,
  | "id"
  | "modelName"
  | "resolution"
  | "operationType"
  | "price"
  | "status"
  | "failureCategory"
  | "createdAt"
  | "startedAt"
  | "completedAt"
> {
  userNo: string | null;
  billingStatus: "reserved" | "captured" | "released";
  attempts: AdminImageAttempt[];
}

export const ADMIN_IMAGE_TASK_PAGE_SIZE = 20;
export const ADMIN_IMAGE_TASK_MAX_PAGE = 10_000;

export interface AdminImageTaskQuery {
  detailId?: string;
  page?: number;
  keyword?: string;
  status?: OfficialGenerationTaskStatus;
  withFailures?: boolean;
  skipTotal?: boolean;
}
export interface AdminImageTaskPage {
  detail?: AdminImageTaskLog | null;
  items: AdminImageTaskLog[];
  total: number | null;
}

export interface AdminOfficialModel extends OfficialModelSummary {
  primaryEnabled?: boolean;
  fallbackChannels?: AdminImageChannel[];
  imageApiProtocolSetting: ImageApiProtocolSetting;
  imageApiProtocol: ImageApiProtocol;
  parameterTemplateSetting?: OfficialImageParameterTemplateSetting;
  providerRevisionId: string;
  providerName: string;
  upstreamModelId: string;
  status: OfficialModelStatus;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AdminUpdateOfficialModelRequest = { expectedUpdatedAt: string } & (
  AdminUpsertOfficialModelRequest | { status: OfficialModelStatus }
);
export interface AdminUpsertOfficialModelRequest {
  primaryEnabled?: boolean;
  fallbackChannels?: AdminImageChannel[];
  imageApiProtocol?: ImageApiProtocolSetting;
  parameterTemplate?: OfficialImageParameterTemplateSetting;
  providerRevisionId: string;
  publicName: string;
  upstreamModelId: string;
  capabilities: OfficialModelSummary["capabilities"];
  prices: OfficialModelPrices;
  status: OfficialModelStatus;
}

export interface AdminCreditSettings {
  signupBonus: number;
  signupBonusEnabledAt: string | null;
  updatedAt: string;
}

export interface AdminUpdateCreditSettingsRequest {
  signupBonus: number;
}

export interface AdminCreateRedemptionBatchRequest {
  creditAmount: number;
  codeCount: number;
  expiresAt?: string | null;
  note?: string | null;
}

export interface AdminRedemptionBatch {
  id: string;
  creditAmount: number;
  codeCount: number;
  redeemedCount: number;
  expiresAt: string | null;
  note: string | null;
  status: "active" | "revoked";
  createdAt: string;
}

export interface AdminCreatedRedemptionBatch extends AdminRedemptionBatch {
  codes: string[];
}

export interface AdminCreditAdjustmentRequest {
  delta: number;
  reason: string;
}
