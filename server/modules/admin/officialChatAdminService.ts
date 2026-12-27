import { randomUUID } from "node:crypto";
import type {
  AdminOfficialChatModel,
  AdminSaveOfficialChatModel,
} from "@ai-canvas-cloud/contracts";
import { AdminSaveOfficialChatModelSchema } from "@ai-canvas-cloud/contracts/official-generation-http-schema";
import { Value } from "@sinclair/typebox/value";
import { FormatRegistry } from "@sinclair/typebox";
if (!FormatRegistry.Has("uuid"))
  FormatRegistry.Set("uuid", (value) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    ),
  );
import { withTransaction, type DbPool } from "../../db/postgres.js";
import type { AdminService } from "./service.js";
import type { AdminRequestContext } from "./types.js";
import { AdminAccessError } from "./security.js";
import { requireActiveProvider } from "./officialProviderLifecycle.js";
import { insertAdminAuditEvent } from "./adminAudit.js";

export interface AdminOfficialChatService {
  list(
    context: AdminRequestContext,
  ): Promise<{ items: AdminOfficialChatModel[] }>;
  save(
    id: string | null,
    input: AdminSaveOfficialChatModel,
    context: AdminRequestContext,
  ): Promise<AdminOfficialChatModel>;
}
interface ModelRow {
  id: string;
  provider_revision_id: string;
  provider_name: string;
  upstream_model_id: string;
  public_name: string;
  supports_vision: boolean;
  context_characters: number;
  max_output_tokens: number;
  price: number;
  status: "active" | "disabled";
}
const select = `SELECT m.*,p.display_name AS provider_name FROM public.official_chat_models m JOIN public.official_provider_revisions p ON p.id=m.provider_revision_id`;
function model(row: ModelRow): AdminOfficialChatModel {
  return {
    id: row.id,
    name: row.public_name,
    providerRevisionId: row.provider_revision_id,
    providerName: row.provider_name,
    upstreamModelId: row.upstream_model_id,
    supportsVision: row.supports_vision,
    contextCharacters: row.context_characters,
    maxOutputTokens: row.max_output_tokens,
    price: row.price,
    status: row.status,
  };
}
export function createPostgresAdminOfficialChatService(
  pool: DbPool,
  options: { adminService: AdminService; auditSecret: string },
): AdminOfficialChatService {
  return {
    async list(context) {
      await options.adminService.requirePermission(
        context,
        "official_generation.write",
      );
      const result = await pool.query<ModelRow>(
        `${select} WHERE m.deleted_at IS NULL ORDER BY m.created_at DESC,m.id`,
      );
      return { items: result.rows.map(model) };
    },
    async save(id, input, context) {
      const session = await options.adminService.requirePermission(
        context,
        "official_generation.write",
      );
      if (!Value.Check(AdminSaveOfficialChatModelSchema, input))
        throw new AdminAccessError(
          400,
          "VALIDATION_FAILED",
          "文本模型配置无效",
        );
      const modelId = id ?? randomUUID();
      await withTransaction(pool, async (client) => {
        await requireActiveProvider(client, input.providerRevisionId);
        const values = [
          modelId,
          input.providerRevisionId,
          input.publicName.trim(),
          input.upstreamModelId.trim(),
          input.supportsVision,
          input.contextCharacters,
          input.maxOutputTokens,
          input.price,
          input.status,
        ];
        if (id) {
          const result = await client.query(
            "UPDATE public.official_chat_models SET provider_revision_id=$2,public_name=$3,upstream_model_id=$4,supports_vision=$5,context_characters=$6,max_output_tokens=$7,price=$8,status=$9,updated_at=now() WHERE id=$1 AND deleted_at IS NULL",
            values,
          );
          if (!result.rowCount)
            throw new AdminAccessError(
              404,
              "RESOURCE_NOT_FOUND",
              "文本模型不存在",
            );
        } else
          await client.query(
            "INSERT INTO public.official_chat_models(id,provider_revision_id,public_name,upstream_model_id,supports_vision,context_characters,max_output_tokens,price,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
            values,
          );
        await insertAdminAuditEvent(
          client,
          {
            actor: session.admin,
            action: id
              ? "admin.official_chat_model.updated"
              : "admin.official_chat_model.created",
            targetType: "official_chat_model",
            targetId: modelId,
            result: "success",
            requestId: context.requestId,
            ipAddress: context.ipAddress,
            userAgent: context.userAgent,
            after: {
              name: input.publicName,
              price: input.price,
              status: input.status,
              supportsVision: input.supportsVision,
            },
          },
          options.auditSecret,
        );
      });
      return model(
        (
          await pool.query<ModelRow>(
            `${select} WHERE m.id=$1 AND m.deleted_at IS NULL`,
            [modelId],
          )
        ).rows[0]!,
      );
    },
  };
}
export function createUnavailableAdminOfficialChatService(): AdminOfficialChatService {
  const unavailable = async (): Promise<never> => {
    throw new AdminAccessError(
      503,
      "SERVICE_UNAVAILABLE",
      "官方聊天管理暂不可用",
    );
  };
  return { list: unavailable, save: unavailable };
}
