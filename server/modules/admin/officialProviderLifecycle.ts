import type { AdminOfficialProviderSummary } from "@ai-canvas-cloud/contracts";
import type { DbClient, DbPool } from "../../db/postgres.js";
import type { SecretEnvelope } from "../official-generation/crypto.js";
import { AdminAccessError } from "./security.js";

type ProviderRow = {
  id: string;
  display_name: string;
  protocol: AdminOfficialProviderSummary["protocol"];
  base_url: string;
  status: AdminOfficialProviderSummary["status"];
  created_at: Date;
  image_count: number;
  chat_models: AdminOfficialProviderSummary["linkedChatModels"];
};

const SELECT_PROVIDER = `
  SELECT p.id, p.display_name, p.protocol, p.base_url, p.status, p.created_at,
    (SELECT count(*)::int FROM public.official_models m WHERE m.deleted_at IS NULL AND
      (m.provider_revision_id=p.id OR EXISTS (SELECT 1 FROM public.official_model_fallbacks f WHERE f.model_id=m.id AND f.provider_revision_id=p.id))) AS image_count,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'name',public_name) ORDER BY created_at,id)
              FROM public.official_chat_models WHERE provider_revision_id=p.id AND deleted_at IS NULL), '[]'::jsonb) AS chat_models
  FROM public.official_provider_revisions p WHERE p.status <> 'retired'`;

function summary(row: ProviderRow): AdminOfficialProviderSummary {
  return {
    id: row.id,
    displayName: row.display_name,
    protocol: row.protocol,
    baseUrl: row.base_url,
    status: row.status,
    credentialsConfigured: true,
    createdAt: new Date(row.created_at).toISOString(),
    imageModelCount: row.image_count,
    chatModelCount: row.chat_models.length,
    linkedChatModels: row.chat_models,
  };
}

function missingProvider() {
  return new AdminAccessError(
    404,
    "RESOURCE_NOT_FOUND",
    "服务商已删除或配置已更新，请刷新列表",
  );
}

export async function listCurrentProviders(pool: DbPool) {
  const result = await pool.query<ProviderRow>(
    `${SELECT_PROVIDER} ORDER BY p.created_at DESC, p.id`,
  );
  return result.rows.map(summary);
}

export async function findCurrentProvider(client: DbClient, id: string) {
  const result = await client.query<ProviderRow>(
    `${SELECT_PROVIDER} AND p.id=$1`,
    [id],
  );
  if (!result.rows[0]) throw missingProvider();
  return summary(result.rows[0]);
}

// Serialize lifecycle changes with new model bindings. Read counts only after
// acquiring this lock so that a just-committed binding is visible to deletion.
export async function lockCurrentProvider(client: DbClient, id: string) {
  const result = await client.query<{
    status: AdminOfficialProviderSummary["status"];
    base_url: string;
    credential_envelope: SecretEnvelope;
  }>(
    `SELECT status, base_url, credential_envelope FROM public.official_provider_revisions
     WHERE id=$1 AND status <> 'retired' FOR UPDATE`,
    [id],
  );
  if (!result.rows[0]) throw missingProvider();
  return result.rows[0];
}

export async function requireActiveProvider(client: DbClient, id: string) {
  const result = await client.query<{ status: string }>(
    `SELECT status FROM public.official_provider_revisions
     WHERE id=$1 AND status <> 'retired' FOR SHARE`,
    [id],
  );
  if (!result.rows[0]) throw missingProvider();
  if (result.rows[0].status !== "active")
    throw new AdminAccessError(
      409,
      "OFFICIAL_PROVIDER_DISABLED",
      "服务商已停用，请重新启用或选择其他服务商",
    );
}
