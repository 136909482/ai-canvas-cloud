/* eslint-disable @typescript-eslint/no-explicit-any -- SQL result rows are projected immediately into public DTOs. */
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { preparePublicHttps } from "../official-generation/publicHttps.js";
import type {
  AdminCreateOfficialProviderRequest,
  AdminDeleteOfficialModelRequest,
  AdminUpdateOfficialProviderRequest,
  AdminCreateRedemptionBatchRequest,
  AdminCreatedRedemptionBatch,
  AdminCreditAdjustmentRequest,
  AdminCreditSettings,
  AdminImageTaskQuery,
  AdminImageTaskPage,
  AdminOfficialModel,
  AdminOfficialProviderSummary,
  AdminOfficialProviderModelOption,
  AdminRedemptionBatch,
  AdminUpdateCreditSettingsRequest,
  AdminUpsertOfficialModelRequest,
  AdminUpdateOfficialModelRequest,
  CreditBalance,
  CreditLedgerPage,
  ImageApiProtocolSetting,
} from "@ai-canvas-cloud/contracts";
import {
  resolveImageApiProtocol,
  resolveOfficialImageParameterTemplate,
} from "@ai-canvas-cloud/contracts";
import type { DbClient, DbPool } from "../../db/postgres.js";
import { withTransaction } from "../../db/postgres.js";
import {
  openSecret,
  sealSecret,
  type SecretEnvelope,
  type SecretKeyring,
} from "../official-generation/crypto.js";
import {
  findCurrentProvider,
  listCurrentProviders,
  lockCurrentProvider,
  requireActiveProvider,
} from "./officialProviderLifecycle.js";
import { readOfficialImageLog } from "./officialImageLog.js";
import { insertAdminAuditEvent } from "./adminAudit.js";
import { AdminAccessError } from "./security.js";
import type { AdminRequestContext } from "./types.js";
import type { AdminService } from "./service.js";

export interface AdminOfficialGenerationService {
  listProviders(
    context: AdminRequestContext,
  ): Promise<{ items: AdminOfficialProviderSummary[] }>;
  createProvider(
    input: AdminCreateOfficialProviderRequest,
    context: AdminRequestContext,
  ): Promise<AdminOfficialProviderSummary>;
  updateProvider(
    providerId: string,
    input: AdminUpdateOfficialProviderRequest,
    context: AdminRequestContext,
  ): Promise<AdminOfficialProviderSummary>;
  setProviderEnabled(
    providerId: string,
    enabled: boolean,
    context: AdminRequestContext,
  ): Promise<AdminOfficialProviderSummary>;
  deleteProvider(
    providerId: string,
    context: AdminRequestContext,
  ): Promise<{ ok: true }>;
  testProvider(
    providerId: string,
    context: AdminRequestContext,
  ): Promise<{ ok: true }>;
  listProviderModels(
    providerId: string,
    context: AdminRequestContext,
  ): Promise<{ items: AdminOfficialProviderModelOption[] }>;
  listImageTasks(
    query: AdminImageTaskQuery,
    context: AdminRequestContext,
  ): Promise<AdminImageTaskPage>;
  listModels(
    context: AdminRequestContext,
  ): Promise<{ items: AdminOfficialModel[] }>;
  createModel(
    input: AdminUpsertOfficialModelRequest,
    context: AdminRequestContext,
  ): Promise<AdminOfficialModel>;
  updateModel(
    modelId: string,
    input: AdminUpdateOfficialModelRequest,
    context: AdminRequestContext,
  ): Promise<AdminOfficialModel>;
  deleteModel(
    modelId: string,
    input: AdminDeleteOfficialModelRequest,
    context: AdminRequestContext,
  ): Promise<{ ok: true }>;
  setModelArchived(
    modelId: string,
    archived: boolean,
    context: AdminRequestContext,
    expectedUpdatedAt: string,
  ): Promise<AdminOfficialModel>;
  getCreditSettings(context: AdminRequestContext): Promise<AdminCreditSettings>;
  updateCreditSettings(
    input: AdminUpdateCreditSettingsRequest,
    context: AdminRequestContext,
  ): Promise<AdminCreditSettings>;
  listRedemptionBatches(
    context: AdminRequestContext,
  ): Promise<{ items: AdminRedemptionBatch[] }>;
  createRedemptionBatch(
    input: AdminCreateRedemptionBatchRequest,
    context: AdminRequestContext,
  ): Promise<AdminCreatedRedemptionBatch>;
  revokeRedemptionBatch(
    batchId: string,
    context: AdminRequestContext,
  ): Promise<AdminRedemptionBatch>;
  getUserCredits(
    userId: string,
    context: AdminRequestContext,
  ): Promise<{ balance: CreditBalance; entries: CreditLedgerPage["items"] }>;
  adjustUserCredits(
    userId: string,
    input: AdminCreditAdjustmentRequest,
    context: AdminRequestContext,
  ): Promise<{ balance: CreditBalance }>;
}

async function safeBaseUrl(value: string, purpose?: "probe" | "models") {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new AdminAccessError(
      400,
      "VALIDATION_FAILED",
      "Provider URL is invalid",
    );
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new AdminAccessError(
      400,
      "VALIDATION_FAILED",
      "Provider URL must be a credential-free HTTPS URL",
    );
  }
  if (purpose) {
    const path = url.pathname.replace(/\/$/, "");
    url.pathname =
      purpose === "probe" || path.endsWith("/v1")
        ? `${path}/models`
        : `${path}/v1/models`;
  }
  try {
    return await preparePublicHttps(url);
  } catch {
    throw new AdminAccessError(
      400,
      "VALIDATION_FAILED",
      "Provider host is not allowed",
    );
  }
}

function iso(value: Date | string) {
  return new Date(value).toISOString();
}
function balance(row: {
  available_balance: number;
  reserved_balance: number;
  updated_at: Date | string;
}): CreditBalance {
  return {
    available: Number(row.available_balance),
    reserved: Number(row.reserved_balance),
    updatedAt: iso(row.updated_at),
  };
}
function model(row: any): AdminOfficialModel {
  return {
    id: row.id,
    name: row.public_name,
    providerRevisionId: row.provider_revision_id,
    providerName: row.provider_name,
    primaryEnabled: row.primary_enabled,
    fallbackChannels: row.fallback_channels,
    upstreamModelId: row.upstream_model_id,
    imageApiProtocolSetting: row.image_api_protocol,
    imageApiProtocol: resolveImageApiProtocol(
      row.upstream_model_id,
      row.image_api_protocol,
    ),
    parameterTemplateSetting: row.parameter_template ?? "auto",
    parameterTemplate: resolveOfficialImageParameterTemplate(
      row.parameter_template,
      row.upstream_model_id,
      row.image_api_protocol,
    ),
    capabilities: {
      generate: row.supports_generate,
      edit: row.supports_edit,
      references: row.supports_references,
    },
    prices: { "1K": row.price_1k, "2K": row.price_2k, "4K": row.price_4k },
    status: row.status,
    archivedAt: row.archived_at == null ? null : iso(row.archived_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}
function batch(row: any): AdminRedemptionBatch {
  return {
    id: row.id,
    creditAmount: Number(row.credit_amount),
    codeCount: Number(row.code_count),
    redeemedCount: Number(row.redeemed_count),
    expiresAt: row.expires_at ? iso(row.expires_at) : null,
    note: row.note,
    status: row.status,
    createdAt: iso(row.created_at),
  };
}
function generatedCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(20);
  const raw = `AIC${[...bytes].map((value) => alphabet[value % alphabet.length]).join("")}`;
  return raw.match(/.{1,4}/g)!.join("-");
}
function normalizedCode(value: string) {
  return value.replaceAll("-", "");
}

const MODEL_SELECT = `
  SELECT m.id::text, m.provider_revision_id::text, p.display_name AS provider_name,
         m.primary_enabled,
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'providerRevisionId',f.provider_revision_id,'upstreamModelId',f.upstream_model_id,
           'imageApiProtocol',f.image_api_protocol,'parameterTemplate',f.parameter_template,'enabled',f.enabled
         ) ORDER BY f.priority) FROM public.official_model_fallbacks f WHERE f.model_id=m.id),'[]'::jsonb) AS fallback_channels,
         m.public_name, m.upstream_model_id, m.parameter_template, m.image_api_protocol, m.supports_generate, m.supports_edit,
         m.supports_references, m.price_1k, m.price_2k, m.price_4k,
         m.status, m.archived_at, m.created_at, m.updated_at
  FROM public.official_models m
  JOIN public.official_provider_revisions p ON p.id = m.provider_revision_id
  WHERE m.deleted_at IS NULL
`;

async function lockChannels(
  client: DbClient,
  input: AdminUpsertOfficialModelRequest,
  modelId?: string,
) {
  if (!Object.values(input.prices).some((price) => price !== null))
    throw new AdminAccessError(
      400,
      "VALIDATION_FAILED",
      "请至少开放一种分辨率。",
    );
  const channels = [
    { ...input, enabled: input.primaryEnabled ?? true },
    ...(input.fallbackChannels ?? []),
  ];
  const unique = new Set(
    channels.map((c) =>
      JSON.stringify([
        c.providerRevisionId.toLowerCase(),
        c.upstreamModelId.trim().toLowerCase(),
      ]),
    ),
  );
  if (
    !input.publicName.trim() ||
    channels.length > 12 ||
    channels.some((c) => !c.upstreamModelId.trim()) ||
    unique.size !== channels.length
  )
    throw new AdminAccessError(
      400,
      "VALIDATION_FAILED",
      "请填写名称和上游模型 ID，同一服务商的相同模型不能重复添加。",
    );
  // Concurrent edits lock providers in a consistent order. A disabled provider
  // may remain bound while its other channels are maintained.
  const ids = [
    ...new Set(channels.map((c) => c.providerRevisionId.toLowerCase())),
  ];
  const providers = await client.query<{
    id: string;
    status: string;
    bound: boolean;
  }>(
    `
    SELECT p.id,p.status,EXISTS(SELECT 1 FROM public.official_models m WHERE m.id=$2 AND
      (m.provider_revision_id=p.id OR EXISTS (SELECT 1 FROM public.official_model_fallbacks f WHERE f.model_id=m.id AND f.provider_revision_id=p.id))) AS bound
    FROM public.official_provider_revisions p WHERE p.id=ANY($1::uuid[]) AND p.status<>'retired' ORDER BY p.id FOR SHARE OF p`,
    [ids, modelId ?? null],
  );
  for (const id of ids) {
    const p = providers.rows.find((row) => row.id === id);
    if (!p || (p.status !== "active" && !p.bound))
      await requireActiveProvider(client, id);
  }
}

async function saveFallbacks(
  client: DbClient,
  id: string,
  input: AdminUpsertOfficialModelRequest,
) {
  if (input.fallbackChannels === undefined) return;
  await client.query(
    "DELETE FROM public.official_model_fallbacks WHERE model_id=$1",
    [id],
  );
  const channels = input.fallbackChannels;
  if (!channels.length) return;
  await client.query(
    `INSERT INTO public.official_model_fallbacks
      (model_id,priority,provider_revision_id,upstream_model_id,image_api_protocol,parameter_template,enabled)
      SELECT $1,(idx+1)::int,provider,model,protocol,template,enabled
      FROM unnest($2::uuid[],$3::text[],$4::text[],$5::text[],$6::boolean[])
        WITH ORDINALITY AS c(provider,model,protocol,template,enabled,idx)`,
    [
      id,
      channels.map((c) => c.providerRevisionId),
      channels.map((c) => c.upstreamModelId.trim()),
      channels.map((c) => c.imageApiProtocol ?? "auto"),
      channels.map((c) => c.parameterTemplate ?? "auto"),
      channels.map((c) => c.enabled),
    ],
  );
}

export function createPostgresAdminOfficialGenerationService(
  pool: DbPool,
  options: {
    adminService: AdminService;
    keyring: SecretKeyring;
    redemptionCodePepper: string;
    auditSecret: string;
  },
): AdminOfficialGenerationService {
  async function saveProvider(
    previousId: string | null,
    input: AdminUpdateOfficialProviderRequest,
    context: AdminRequestContext,
  ) {
    const session = await options.adminService.requirePermission(
      context,
      "official_generation.write",
    );
    const displayName = input.displayName.trim();
    const apiKey = input.apiKey?.trim();
    if (!displayName || (input.apiKey !== undefined && !apiKey))
      throw new AdminAccessError(
        400,
        "VALIDATION_FAILED",
        "名称和密钥不能只包含空格",
      );
    const baseUrl = (await safeBaseUrl(input.baseUrl)).href.replace(/\/$/, "");
    const id = randomUUID();
    return withTransaction(pool, async (client) => {
      const previous = previousId
        ? await lockCurrentProvider(client, previousId)
        : null;
      if (!apiKey && (!previous || previous.base_url !== baseUrl))
        throw new AdminAccessError(
          400,
          "VALIDATION_FAILED",
          "新建服务商或更改服务地址时，请填写 API Key",
        );
      const credentials = apiKey
        ? sealSecret({ apiKey }, options.keyring)
        : previous!.credential_envelope;
      await client.query(
        `INSERT INTO public.official_provider_revisions
          (id, display_name, protocol, base_url, credential_envelope, created_by_admin_id, status)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)`,
        [
          id,
          displayName,
          input.protocol,
          baseUrl,
          JSON.stringify(credentials),
          session.admin.id,
          previous?.status ?? "active",
        ],
      );
      if (previousId) {
        // Move model bindings only. Submitted tasks keep their immutable revision.
        await client.query(
          `UPDATE public.official_models m SET provider_revision_id=CASE WHEN provider_revision_id=$1 THEN $2 ELSE provider_revision_id END, updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 millisecond')
           WHERE deleted_at IS NULL AND (provider_revision_id=$1 OR EXISTS(SELECT 1 FROM public.official_model_fallbacks f WHERE f.model_id=m.id AND f.provider_revision_id=$1))`,
          [previousId, id],
        );
        await client.query(
          "UPDATE public.official_model_fallbacks f SET provider_revision_id=$2 FROM public.official_models m WHERE f.model_id=m.id AND f.provider_revision_id=$1 AND m.deleted_at IS NULL",
          [previousId, id],
        );
        await client.query(
          "UPDATE public.official_chat_models SET provider_revision_id=$2, updated_at=now() WHERE provider_revision_id=$1 AND deleted_at IS NULL",
          [previousId, id],
        );
        await client.query(
          "UPDATE public.official_provider_revisions SET status='retired' WHERE id=$1",
          [previousId],
        );
      }
      await insertAdminAuditEvent(
        client,
        {
          actor: session.admin,
          action: previousId
            ? "admin.official_provider.updated"
            : "admin.official_provider.created",
          targetType: "official_provider_revision",
          targetId: id,
          result: "success",
          requestId: context.requestId,
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
          after: {
            previousId,
            protocol: input.protocol,
            baseUrl: new URL(baseUrl).origin,
            credentialsChanged: !!apiKey,
          },
        },
        options.auditSecret,
      );
      return findCurrentProvider(client, id);
    });
  }

  async function changeProviderStatus(
    id: string,
    status: "active" | "disabled" | "retired",
    context: AdminRequestContext,
  ) {
    const session = await options.adminService.requirePermission(
      context,
      "official_generation.write",
    );
    return withTransaction(pool, async (client) => {
      const current = await lockCurrentProvider(client, id);
      const item = await findCurrentProvider(client, id);
      if (current.status === status) return item;
      if (status === "retired" && (item.imageModelCount || item.chatModelCount))
        throw new AdminAccessError(
          409,
          "OFFICIAL_PROVIDER_IN_USE",
          `仍关联 ${item.imageModelCount} 个图片模型和 ${item.chatModelCount} 个对话模型。请先在图片模型中移除该渠道、换绑服务商或删除关联模型。`,
        );
      await client.query(
        "UPDATE public.official_provider_revisions SET status=$2 WHERE id=$1",
        [id, status],
      );
      const action = {
        active: "enabled",
        disabled: "disabled",
        retired: "deleted",
      }[status];
      await insertAdminAuditEvent(
        client,
        {
          actor: session.admin,
          action: `admin.official_provider.${action}`,
          targetType: "official_provider_revision",
          targetId: id,
          result: "success",
          requestId: context.requestId,
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
          before: { status: current.status },
          after: { status },
        },
        options.auditSecret,
      );
      return status === "retired" ? null : { ...item, status };
    });
  }

  async function settings() {
    const result = await pool.query<any>(`
      SELECT signup_bonus, signup_bonus_enabled_at, updated_at
      FROM public.credit_settings WHERE singleton = true
    `);
    const row = result.rows[0];
    return {
      signupBonus: Number(row.signup_bonus),
      signupBonusEnabledAt: row.signup_bonus_enabled_at
        ? iso(row.signup_bonus_enabled_at)
        : null,
      updatedAt: iso(row.updated_at),
    };
  }
  async function lockModelLifecycle(client: DbClient, id: string) {
    const result = await client.query<{
      archived_at: Date | null;
      updated_at: Date;
      provider_revision_id: string;
      image_api_protocol: ImageApiProtocolSetting;
      status: AdminOfficialModel["status"];
    }>(
      `SELECT status, archived_at, updated_at, image_api_protocol,provider_revision_id FROM public.official_models WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [id],
    );
    const row = result.rows[0];
    if (!row)
      throw new AdminAccessError(
        404,
        "RESOURCE_NOT_FOUND",
        "Official model was not found",
      );
    return row;
  }

  async function findModel(id: string, db: DbClient | DbPool = pool) {
    const result = await db.query<any>(`${MODEL_SELECT} AND m.id = $1`, [id]);
    if (!result.rows[0])
      throw new AdminAccessError(
        404,
        "RESOURCE_NOT_FOUND",
        "Official model was not found",
      );
    return model(result.rows[0]);
  }
  async function findBatch(id: string) {
    const result = await pool.query<any>(
      `SELECT id::text, credit_amount, code_count, redeemed_count, expires_at, note, status, created_at FROM public.redemption_code_batches WHERE id = $1`,
      [id],
    );
    if (!result.rows[0])
      throw new AdminAccessError(
        404,
        "RESOURCE_NOT_FOUND",
        "Redemption batch was not found",
      );
    return batch(result.rows[0]);
  }
  async function ensureAdminAccount(client: DbClient, userId: string) {
    const user = await client.query<{ created_at: Date | string }>(
      `SELECT created_at FROM public."user" WHERE id = $1 AND status <> 'deleted'`,
      [userId],
    );
    if (user.rowCount !== 1)
      throw new AdminAccessError(
        404,
        "RESOURCE_NOT_FOUND",
        "User was not found",
      );
    const inserted = await client.query(
      `INSERT INTO public.credit_accounts (user_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING user_id`,
      [userId],
    );
    if (inserted.rowCount !== 1) return;
    const creditSettings = await client.query<{
      signup_bonus: number;
      signup_bonus_enabled_at: Date | string | null;
    }>(
      `SELECT signup_bonus, signup_bonus_enabled_at FROM public.credit_settings WHERE singleton = true`,
    );
    const setting = creditSettings.rows[0];
    if (
      setting &&
      Number(setting.signup_bonus) > 0 &&
      setting.signup_bonus_enabled_at &&
      new Date(user.rows[0]!.created_at).getTime() >=
        new Date(setting.signup_bonus_enabled_at).getTime()
    ) {
      const amount = Number(setting.signup_bonus);
      await client.query(
        `UPDATE public.credit_accounts SET available_balance=$2,updated_at=now() WHERE user_id=$1`,
        [userId, amount],
      );
      await client.query(
        `INSERT INTO public.credit_ledger_entries (user_id,entry_type,available_delta,reserved_delta,available_balance,reserved_balance,reference_type,reference_id,public_note) VALUES ($1,'signup_bonus',$2,0,$2,0,'user',$1,'注册赠送') ON CONFLICT DO NOTHING`,
        [userId, amount],
      );
    }
  }

  return {
    async listProviders(context) {
      await options.adminService.requirePermission(
        context,
        "official_generation.write",
      );
      return { items: await listCurrentProviders(pool) };
    },
    createProvider(input, context) {
      return saveProvider(null, input, context);
    },
    updateProvider(providerId, input, context) {
      return saveProvider(providerId, input, context);
    },
    async setProviderEnabled(providerId, enabled, context) {
      const result = await changeProviderStatus(
        providerId,
        enabled ? "active" : "disabled",
        context,
      );
      return result!;
    },
    async deleteProvider(providerId, context) {
      await changeProviderStatus(providerId, "retired", context);
      return { ok: true };
    },
    async testProvider(providerId, context) {
      await options.adminService.requirePermission(
        context,
        "official_generation.write",
      );
      const result = await pool.query<{
        base_url: string;
        credential_envelope: SecretEnvelope;
      }>(
        `SELECT base_url,credential_envelope FROM public.official_provider_revisions WHERE id = $1 AND status <> 'retired'`,
        [providerId],
      );
      if (!result.rows[0])
        throw new AdminAccessError(
          404,
          "RESOURCE_NOT_FOUND",
          "Official provider was not found",
        );
      const endpoint = await safeBaseUrl(result.rows[0].base_url, "probe");
      const { apiKey } = openSecret<{ apiKey: string }>(
        result.rows[0].credential_envelope,
        options.keyring,
      );
      const response = await endpoint
        .request({
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(15_000),
        })
        .catch(() => null);
      const contentLength = Number(
        response?.headers.get("content-length") ?? 0,
      );
      if (!response?.ok || contentLength > 1024 * 1024) {
        await response?.body?.cancel().catch(() => undefined);
        throw new AdminAccessError(
          409,
          "VALIDATION_FAILED",
          "Provider connection or authentication test failed",
        );
      }
      await response.body?.cancel().catch(() => undefined);
      return { ok: true };
    },
    async listProviderModels(providerId, context) {
      await options.adminService.requirePermission(
        context,
        "official_generation.write",
      );
      const result = await pool.query<{
        base_url: string;
        credential_envelope: SecretEnvelope;
      }>(
        `SELECT base_url, credential_envelope FROM public.official_provider_revisions WHERE id = $1 AND status = 'active'`,
        [providerId],
      );
      if (!result.rows[0])
        throw new AdminAccessError(
          404,
          "RESOURCE_NOT_FOUND",
          "Official provider was not found",
        );
      const { apiKey } = openSecret<{ apiKey: string }>(
        result.rows[0].credential_envelope,
        options.keyring,
      );
      const endpoint = await safeBaseUrl(result.rows[0].base_url, "models");
      const response = await endpoint
        .request({
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(15_000),
        })
        .catch(() => null);
      if (!response?.ok) {
        await response?.body?.cancel().catch(() => undefined);
        throw new AdminAccessError(
          409,
          "VALIDATION_FAILED",
          "Provider 模型目录获取失败",
        );
      }
      const contentLength = Number(response.headers.get("content-length") ?? 0);
      if (contentLength > 1024 * 1024) {
        await response.body?.cancel().catch(() => undefined);
        throw new AdminAccessError(
          409,
          "VALIDATION_FAILED",
          "Provider 响应过大",
        );
      }
      const payload = (await response.json().catch(() => null)) as {
        data?: unknown[];
        models?: unknown[];
      } | null;
      await response.body?.cancel().catch(() => undefined);
      const rows = Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload?.models)
          ? payload.models
          : [];
      const items = rows
        .map((item) => {
          if (typeof item === "string") return { id: item, name: null };
          if (!item || typeof item !== "object") return null;
          const value = item as {
            id?: unknown;
            name?: unknown;
            model?: unknown;
          };
          const id =
            typeof value.id === "string"
              ? value.id
              : typeof value.model === "string"
                ? value.model
                : "";
          return id
            ? {
                id: id.slice(0, 200),
                name:
                  typeof value.name === "string"
                    ? value.name.slice(0, 200)
                    : null,
              }
            : null;
        })
        .filter((item): item is AdminOfficialProviderModelOption =>
          Boolean(item),
        );
      return { items: items.slice(0, 500) };
    },
    async listImageTasks(query, context) {
      await options.adminService.requirePermission(
        context,
        "official_generation.write",
      );
      return readOfficialImageLog(pool, query);
    },
    async listModels(context) {
      await options.adminService.requirePermission(
        context,
        "official_generation.write",
      );
      const result = await pool.query<any>(
        `${MODEL_SELECT} ORDER BY m.created_at DESC`,
      );
      return { items: result.rows.map(model) };
    },
    async createModel(input, context) {
      const session = await options.adminService.requirePermission(
        context,
        "official_generation.write",
      );
      const id = randomUUID();
      await withTransaction(pool, async (client) => {
        await lockChannels(client, input);
        await client.query(
          `
          INSERT INTO public.official_models (
            id, provider_revision_id, public_name, upstream_model_id,
            supports_generate, supports_edit, supports_references,
            price_1k, price_2k, price_4k, status, parameter_template, image_api_protocol,primary_enabled
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        `,
          [
            id,
            input.providerRevisionId,
            input.publicName.trim(),
            input.upstreamModelId.trim(),
            input.capabilities.generate,
            input.capabilities.edit,
            input.capabilities.references,
            input.prices["1K"],
            input.prices["2K"],
            input.prices["4K"],
            input.status,
            input.parameterTemplate ?? "auto",
            input.imageApiProtocol ?? "auto",
            input.primaryEnabled ?? true,
          ],
        );
        await saveFallbacks(client, id, input);
        await insertAdminAuditEvent(
          client,
          {
            actor: session.admin,
            action: "admin.official_model.created",
            targetType: "official_model",
            targetId: id,
            result: "success",
            requestId: context.requestId,
            ipAddress: context.ipAddress,
            userAgent: context.userAgent,
            after: {
              publicName: input.publicName,
              channelCount: input.fallbackChannels
                ? input.fallbackChannels.length + 1
                : undefined,
              parameterTemplate: input.parameterTemplate ?? "auto",
              imageApiProtocol: input.imageApiProtocol ?? "auto",
              prices: input.prices,
              status: input.status,
            },
          },
          options.auditSecret,
        );
      });
      return findModel(id);
    },
    async updateModel(modelId, input, context) {
      const session = await options.adminService.requirePermission(
        context,
        "official_generation.write",
      );
      return withTransaction(pool, async (client) => {
        if ("providerRevisionId" in input)
          await lockChannels(client, input, modelId);
        const current = await lockModelLifecycle(client, modelId);
        if (current.archived_at !== null)
          throw new AdminAccessError(
            409,
            "OFFICIAL_MODEL_ARCHIVED",
            "Restore the official model before editing or enabling it",
          );
        if (iso(current.updated_at) !== input.expectedUpdatedAt)
          throw new AdminAccessError(
            409,
            "OFFICIAL_MODEL_CONFLICT",
            "该模型已由其他操作更新，请刷新后重新编辑。",
          );
        if (!("providerRevisionId" in input)) {
          if (input.status === current.status)
            return findModel(modelId, client);
          await client.query(
            `UPDATE public.official_models SET status=$2,updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 millisecond') WHERE id=$1`,
            [modelId, input.status],
          );
          await insertAdminAuditEvent(
            client,
            {
              actor: session.admin,
              action: "admin.official_model.updated",
              targetType: "official_model",
              targetId: modelId,
              result: "success",
              requestId: context.requestId,
              ipAddress: context.ipAddress,
              userAgent: context.userAgent,
              before: { status: current.status },
              after: { status: input.status },
            },
            options.auditSecret,
          );
          return findModel(modelId, client);
        }
        if (input.fallbackChannels === undefined) {
          const duplicate = await client.query(
            `SELECT 1 FROM public.official_model_fallbacks
            WHERE model_id=$1 AND provider_revision_id=$2 AND lower(upstream_model_id)=lower($3)`,
            [modelId, input.providerRevisionId, input.upstreamModelId.trim()],
          );
          if (duplicate.rowCount)
            throw new AdminAccessError(
              400,
              "VALIDATION_FAILED",
              "该渠道已在备用列表中，请刷新后调整渠道顺序。",
            );
        }
        const imageApiProtocol =
          input.imageApiProtocol ?? current.image_api_protocol;
        await client.query(
          `
          UPDATE public.official_models SET provider_revision_id=$2, public_name=$3,
            upstream_model_id=$4, supports_generate=$5, supports_edit=$6,
            supports_references=$7, price_1k=$8, price_2k=$9, price_4k=$10,
            status=$11, parameter_template=$12, image_api_protocol=$13, primary_enabled=COALESCE($14,primary_enabled), updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 millisecond') WHERE id=$1
        `,
          [
            modelId,
            input.providerRevisionId,
            input.publicName.trim(),
            input.upstreamModelId.trim(),
            input.capabilities.generate,
            input.capabilities.edit,
            input.capabilities.references,
            input.prices["1K"],
            input.prices["2K"],
            input.prices["4K"],
            input.status,
            input.parameterTemplate ?? "auto",
            imageApiProtocol,
            input.primaryEnabled ?? null,
          ],
        );
        await saveFallbacks(client, modelId, input);
        await insertAdminAuditEvent(
          client,
          {
            actor: session.admin,
            action: "admin.official_model.updated",
            targetType: "official_model",
            targetId: modelId,
            result: "success",
            requestId: context.requestId,
            ipAddress: context.ipAddress,
            userAgent: context.userAgent,
            after: {
              publicName: input.publicName,
              channelCount: input.fallbackChannels
                ? input.fallbackChannels.length + 1
                : undefined,
              parameterTemplate: input.parameterTemplate ?? "auto",
              imageApiProtocol,
              prices: input.prices,
              status: input.status,
            },
          },
          options.auditSecret,
        );
        return findModel(modelId, client);
      });
    },
    async deleteModel(modelId, input, context) {
      const session = await options.adminService.requirePermission(
        context,
        "official_generation.write",
      );
      return withTransaction(pool, async (client) => {
        const chat = input.kind === "chat";
        if (input.kind === "image") {
          const current = await lockModelLifecycle(client, modelId);
          if (
            current.provider_revision_id !==
            input.providerRevisionId.toLowerCase()
          )
            throw new AdminAccessError(
              404,
              "RESOURCE_NOT_FOUND",
              "模型已更换服务商，请刷新列表。",
            );
          if (iso(current.updated_at) !== input.expectedUpdatedAt)
            throw new AdminAccessError(
              409,
              "OFFICIAL_MODEL_CONFLICT",
              "该模型配置已变更，请刷新后重新确认删除。",
            );
        }
        // Match the binding that was confirmed. A concurrent reassignment must
        // not turn an old confirmation into a deletion on another provider.
        const result = await client.query(
          `UPDATE ${chat ? "public.official_chat_models" : "public.official_models"}
           SET status='disabled', deleted_at=now(), updated_at=now()
           WHERE id=$1 AND provider_revision_id=$2 AND deleted_at IS NULL`,
          [modelId, input.providerRevisionId],
        );
        if (!result.rowCount)
          throw new AdminAccessError(
            404,
            "RESOURCE_NOT_FOUND",
            "模型已删除或已更换服务商，请刷新列表。",
          );
        await insertAdminAuditEvent(
          client,
          {
            actor: session.admin,
            action: chat
              ? "admin.official_chat_model.deleted"
              : "admin.official_model.deleted",
            targetType: chat ? "official_chat_model" : "official_model",
            targetId: modelId,
            result: "success",
            requestId: context.requestId,
            ipAddress: context.ipAddress,
            userAgent: context.userAgent,
            before: { providerRevisionId: input.providerRevisionId },
            after: { deleted: true },
          },
          options.auditSecret,
        );
        return { ok: true as const };
      });
    },
    async setModelArchived(modelId, archived, context, expectedUpdatedAt) {
      const session = await options.adminService.requirePermission(
        context,
        "official_generation.write",
      );
      return withTransaction(pool, async (client) => {
        const current = await lockModelLifecycle(client, modelId);
        if ((current.archived_at !== null) === archived)
          return findModel(modelId, client);
        if (iso(current.updated_at) !== expectedUpdatedAt)
          throw new AdminAccessError(
            409,
            "OFFICIAL_MODEL_CONFLICT",
            "该模型配置已变更，请刷新后重新确认。",
          );
        await client.query(
          `UPDATE public.official_models
           SET status = 'disabled', archived_at = CASE WHEN $2 THEN now() ELSE NULL END,
               updated_at = GREATEST(clock_timestamp(),updated_at+interval '1 millisecond')
           WHERE id = $1`,
          [modelId, archived],
        );
        const next = await findModel(modelId, client);
        await insertAdminAuditEvent(
          client,
          {
            actor: session.admin,
            action: archived
              ? "admin.official_model.archived"
              : "admin.official_model.restored",
            targetType: "official_model",
            targetId: modelId,
            result: "success",
            requestId: context.requestId,
            ipAddress: context.ipAddress,
            userAgent: context.userAgent,
            before: { status: current.status, archived: !archived },
            after: { status: next.status, archived },
          },
          options.auditSecret,
        );
        return next;
      });
    },
    async getCreditSettings(context) {
      await options.adminService.requirePermission(context, "credit.read");
      return settings();
    },
    async updateCreditSettings(input, context) {
      const session = await options.adminService.requirePermission(
        context,
        "credit.write",
      );
      await withTransaction(pool, async (client) => {
        await client.query(
          `UPDATE public.credit_settings SET signup_bonus=$1, signup_bonus_enabled_at=CASE WHEN $1=0 THEN NULL ELSE COALESCE(signup_bonus_enabled_at, now()) END, updated_by_admin_id=$2, updated_at=now() WHERE singleton=true`,
          [input.signupBonus, session.admin.id],
        );
        await insertAdminAuditEvent(
          client,
          {
            actor: session.admin,
            action: "admin.credit_settings.updated",
            targetType: "credit_settings",
            result: "success",
            requestId: context.requestId,
            ipAddress: context.ipAddress,
            userAgent: context.userAgent,
            after: { signupBonus: input.signupBonus },
          },
          options.auditSecret,
        );
      });
      return settings();
    },
    async listRedemptionBatches(context) {
      await options.adminService.requirePermission(context, "credit.write");
      const result = await pool.query<any>(
        `SELECT id::text, credit_amount, code_count, redeemed_count, expires_at, note, status, created_at FROM public.redemption_code_batches ORDER BY created_at DESC LIMIT 100`,
      );
      return { items: result.rows.map(batch) };
    },
    async createRedemptionBatch(input, context) {
      const session = await options.adminService.requirePermission(
        context,
        "credit.write",
      );
      const id = randomUUID();
      const codes = Array.from({ length: input.codeCount }, generatedCode);
      await withTransaction(pool, async (client) => {
        await client.query(
          `INSERT INTO public.redemption_code_batches (id,credit_amount,code_count,expires_at,note,created_by_admin_id) VALUES ($1,$2,$3,$4,$5,$6)`,
          [
            id,
            input.creditAmount,
            input.codeCount,
            input.expiresAt ?? null,
            input.note?.trim() || null,
            session.admin.id,
          ],
        );
        for (const code of codes) {
          const digest = createHmac("sha256", options.redemptionCodePepper)
            .update(normalizedCode(code))
            .digest("hex");
          await client.query(
            `INSERT INTO public.redemption_codes (batch_id,code_digest,code_suffix) VALUES ($1,$2,$3)`,
            [id, digest, normalizedCode(code).slice(-4)],
          );
        }
        await insertAdminAuditEvent(
          client,
          {
            actor: session.admin,
            action: "admin.redemption_batch.created",
            targetType: "redemption_batch",
            targetId: id,
            result: "success",
            requestId: context.requestId,
            ipAddress: context.ipAddress,
            userAgent: context.userAgent,
            after: {
              creditAmount: input.creditAmount,
              codeCount: input.codeCount,
              expiresAt: input.expiresAt ?? null,
            },
          },
          options.auditSecret,
        );
      });
      return { ...(await findBatch(id)), codes };
    },
    async revokeRedemptionBatch(batchId, context) {
      const session = await options.adminService.requirePermission(
        context,
        "credit.write",
      );
      await withTransaction(pool, async (client) => {
        const result = await client.query(
          `UPDATE public.redemption_code_batches SET status='revoked' WHERE id=$1`,
          [batchId],
        );
        if (result.rowCount !== 1)
          throw new AdminAccessError(
            404,
            "RESOURCE_NOT_FOUND",
            "Redemption batch was not found",
          );
        await insertAdminAuditEvent(
          client,
          {
            actor: session.admin,
            action: "admin.redemption_batch.revoked",
            targetType: "redemption_batch",
            targetId: batchId,
            result: "success",
            requestId: context.requestId,
            ipAddress: context.ipAddress,
            userAgent: context.userAgent,
          },
          options.auditSecret,
        );
      });
      return findBatch(batchId);
    },
    async getUserCredits(userId, context) {
      await options.adminService.requirePermission(context, "credit.read");
      await withTransaction(pool, (client) =>
        ensureAdminAccount(client, userId),
      );
      const [account, entries] = await Promise.all([
        pool.query<any>(
          `SELECT available_balance,reserved_balance,updated_at FROM public.credit_accounts WHERE user_id=$1`,
          [userId],
        ),
        pool.query<any>(
          `SELECT id::text,entry_type,available_delta,reserved_delta,available_balance,reserved_balance,reference_type,reference_id,public_note,created_at FROM public.credit_ledger_entries WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 50`,
          [userId],
        ),
      ]);
      return {
        balance: balance(account.rows[0]),
        entries: entries.rows.map((row: any) => ({
          id: row.id,
          type: row.entry_type,
          availableDelta: row.available_delta,
          reservedDelta: row.reserved_delta,
          availableBalance: row.available_balance,
          reservedBalance: row.reserved_balance,
          referenceType: row.reference_type,
          referenceId: row.reference_id,
          note: row.public_note,
          createdAt: iso(row.created_at),
        })),
      };
    },
    async adjustUserCredits(userId, input, context) {
      const session = await options.adminService.requirePermission(
        context,
        "credit.write",
      );
      if (input.delta === 0)
        throw new AdminAccessError(
          400,
          "VALIDATION_FAILED",
          "Credit adjustment cannot be zero",
        );
      const updated = await withTransaction(pool, async (client) => {
        await ensureAdminAccount(client, userId);
        const account = await client.query<any>(
          `UPDATE public.credit_accounts SET available_balance=available_balance+$2,updated_at=now() WHERE user_id=$1 AND available_balance+$2>=0 RETURNING available_balance,reserved_balance,updated_at`,
          [userId, input.delta],
        );
        if (!account.rows[0])
          throw new AdminAccessError(
            409,
            "VALIDATION_FAILED",
            "Credit adjustment exceeds available balance",
          );
        const referenceId = randomUUID();
        await client.query(
          `INSERT INTO public.credit_ledger_entries (user_id,entry_type,available_delta,reserved_delta,available_balance,reserved_balance,reference_type,reference_id,public_note) VALUES ($1,'admin_adjustment',$2,0,$3,$4,'admin_adjustment',$5,'管理员调整')`,
          [
            userId,
            input.delta,
            account.rows[0].available_balance,
            account.rows[0].reserved_balance,
            referenceId,
          ],
        );
        await insertAdminAuditEvent(
          client,
          {
            actor: session.admin,
            action: "admin.user_credits.adjusted",
            targetType: "user",
            targetId: userId,
            result: "success",
            requestId: context.requestId,
            ipAddress: context.ipAddress,
            userAgent: context.userAgent,
            after: { delta: input.delta, reason: input.reason.trim() },
          },
          options.auditSecret,
        );
        return account.rows[0];
      });
      return { balance: balance(updated) };
    },
  };
}

export function createUnavailableAdminOfficialGenerationService(): AdminOfficialGenerationService {
  const unavailable = async (): Promise<never> => {
    throw new AdminAccessError(
      503,
      "SERVICE_UNAVAILABLE",
      "Official generation administration is unavailable",
    );
  };
  return {
    listProviders: unavailable,
    createProvider: unavailable,
    updateProvider: unavailable,
    setProviderEnabled: unavailable,
    deleteProvider: unavailable,
    testProvider: unavailable,
    listProviderModels: unavailable,
    listImageTasks: unavailable,
    listModels: unavailable,
    createModel: unavailable,
    updateModel: unavailable,
    setModelArchived: unavailable,
    deleteModel: unavailable,
    getCreditSettings: unavailable,
    updateCreditSettings: unavailable,
    listRedemptionBatches: unavailable,
    createRedemptionBatch: unavailable,
    revokeRedemptionBatch: unavailable,
    getUserCredits: unavailable,
    adjustUserCredits: unavailable,
  };
}
