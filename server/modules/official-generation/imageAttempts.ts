import { createHash } from "node:crypto";
import type { DbClient, DbPool } from "../../db/postgres.js";
import type { ImageChannelSnapshot } from "./imageRequest.js";
import type { SecretEnvelope } from "./crypto.js";

type Failure =
  | "safety"
  | "invalid_request"
  | "authentication"
  | "quota"
  | "rate_limited"
  | "upstream"
  | "configuration"
  | "network"
  | "invalid_response"
  | "timeout"
  | "download";

export class ChannelFailure extends Error {
  constructor(
    readonly reason: Failure,
    message?: string,
  ) {
    super(message ?? reason);
  }
}

// Only traverse error metadata, never generated content or echoed prompts.
function errorDetails(value: unknown, depth = 0): string {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object" || depth >= 5) return "";
  const fields = Array.isArray(value)
    ? value
    : Object.entries(value)
        .filter(([key]) =>
          /^(?:error|errors|code|type|status|message|msg|details?|reason|blockReason|category|violation(?:s)?|cause|metadata)$/i.test(
            key,
          ),
        )
        .map(([, item]) => item);
  return fields.map((field) => errorDetails(field, depth + 1)).join(" ");
}

// Only bounded categories may leave the worker. Never log or return the raw response.
export function checkProviderResponse(status: number, body: unknown) {
  const data = body as {
    message?: unknown;
    code?: unknown;
    detail?: unknown;
    msg?: unknown;
    error?:
      | { code?: unknown; type?: unknown; message?: unknown; status?: unknown }
      | string;
    promptFeedback?: { blockReason?: unknown };
    candidates?: Array<{ finishReason?: string }>;
    choices?: Array<{
      finish_reason?: string;
      message?: { refusal?: unknown };
    }>;
  } | null;
  const error = data?.error;
  const details = errorDetails(body);
  const ok = status >= 200 && status < 300;
  const moderationDetails =
    ok && !error
      ? errorDetails({
          code: data?.code,
          message: data?.message,
          msg: data?.msg,
        })
      : details;
  const blocked =
    /safety|blocked|prohibited|content_filter|recitation|image_moderation/i;
  if (
    data?.promptFeedback?.blockReason ||
    (Array.isArray(data?.choices) &&
      data.choices.some(
        (v) => v?.message?.refusal || blocked.test(v?.finish_reason ?? ""),
      )) ||
    (Array.isArray(data?.candidates) &&
      data.candidates.some((v) => blocked.test(v?.finishReason ?? ""))) ||
    /content[_ -]?(?:policy(?:[_ -]?violation)?|filter(?:ed)?|moderation|blocked)|(?:safety|moderation)[_ -]?(?:blocked|violation|rejected|system)|blocked.{0,30}(?:safety|content policy)|敏感词|内容审核.{0,6}(?:未通过|失败|拒绝)|违规|安全策略.{0,6}(?:拦截|拒绝)/i.test(
      moderationDetails,
    ) ||
    ((!ok || !!error) &&
      /\bsafety\b/i.test(details) &&
      !/safety (?:checks?|review) (?:passed|succeeded)/i.test(details))
  )
    throw new ChannelFailure("safety");
  if (ok && !error && !data?.message && !data?.msg && !data?.code) return;
  if (
    status === 402 ||
    /insufficient[_ -]?(quota|balance|credit)|quota[_ -]?exceeded|余额不足|额度不足/i.test(
      details,
    )
  )
    throw new ChannelFailure("quota");
  if (status === 429 || /rate[_ -]?limit|resource_exhausted/i.test(details))
    throw new ChannelFailure("rate_limited");
  if (
    status === 401 ||
    status === 403 ||
    /invalid[_ -]?api[_ -]?key/i.test(details)
  )
    throw new ChannelFailure("authentication");
  if (status === 408 || status === 504 || /gateway[_ -]?timeout/i.test(details))
    throw new ChannelFailure("timeout");
  if (
    status === 404 ||
    /(?:unsupported|does not support|not supported|incompatible).{0,60}(?:model|endpoint|parameter|protocol)|(?:model|endpoint|parameter|protocol).{0,60}(?:unsupported|not supported|not available)|不支持.{0,20}(?:模型|接口|参数)|(?:模型|接口|参数).{0,20}不支持/i.test(
      details,
    ) ||
    /model[_ -]?(not[_ -]?found|unavailable)|no available channel|模型不可用/i.test(
      details,
    )
  )
    throw new ChannelFailure("configuration");
  if (
    status === 400 ||
    status === 422 ||
    /invalid[_ -]?(argument|request|parameter)/i.test(details)
  )
    throw new ChannelFailure("invalid_request");
  if (status >= 200 && status < 300 && !error) return;
  throw new ChannelFailure("upstream");
}

// Reordering a route keeps its cooldown. Changing the upstream configuration
// starts a fresh health history without writing its model ID into the log.
function fingerprint(channel: ImageChannelSnapshot) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        channel.upstreamModelId,
        channel.imageApiProtocol,
        channel.parameterTemplate,
      ]),
    )
    .digest("hex");
}

const COOLING = `
      SELECT count(*)=3 AND bool_and(status='failed') AND max(completed_at)>now()-interval '5 minutes'
      FROM (
        SELECT status,completed_at FROM official_image_attempts
        WHERE model_id=k.model AND provider_revision_id=k.provider AND channel_fingerprint=k.fingerprint
          AND status IN ('succeeded','failed')
          AND (reason IS NULL OR reason NOT IN ('safety','invalid_request','worker_interrupted'))
        ORDER BY completed_at DESC LIMIT 3
      ) recent
`;

// Probe all candidate routes in one round trip using the same health definition
// as the worker. Keep all routes in the snapshot for execution-time rechecks.
export async function readyChannels(
  db: DbClient | DbPool,
  candidates: { modelId: string; channel: ImageChannelSnapshot }[],
) {
  if (candidates.length === 0) return new Set<ImageChannelSnapshot>();
  const result = await db.query<{ idx: number }>(
    `
    SELECT k.idx::int FROM unnest($1::uuid[], $2::uuid[], $3::text[]) WITH ORDINALITY AS k(model,provider,fingerprint,idx)
    WHERE NOT (${COOLING})`,
    [
      candidates.map((c) => c.modelId),
      candidates.map((c) => c.channel.providerRevisionId),
      candidates.map((c) => fingerprint(c.channel)),
    ],
  );
  return new Set(result.rows.map((row) => candidates[row.idx - 1]!.channel));
}

export async function channelState(
  pool: DbPool,
  modelId: string,
  channel: ImageChannelSnapshot,
) {
  const result = await pool.query<{
    base_url: string;
    credential_envelope: SecretEnvelope;
    cooling: boolean;
  }>(
    `
    SELECT p.base_url,p.credential_envelope,(
      ${COOLING}
    ) AS cooling FROM official_provider_revisions p CROSS JOIN (VALUES ($1::uuid,$2::uuid,$3::text)) k(model,provider,fingerprint) WHERE p.id=$2
  `,
    [modelId, channel.providerRevisionId, fingerprint(channel)],
  );
  return result.rows[0];
}

export async function startAttempt(
  pool: DbPool,
  taskId: string,
  channel: ImageChannelSnapshot,
  skip: "cooldown" | "deadline" | null,
) {
  const result = await pool.query(
    `
    INSERT INTO official_image_attempts
      (task_id,model_id,priority,provider_revision_id,channel_fingerprint,image_api_protocol,status,reason,completed_at)
    SELECT id,model_id,$2,$3,$4,$5,CASE WHEN $6::text IS NULL THEN 'running' ELSE 'skipped' END,$6,
           CASE WHEN $6::text IS NOT NULL THEN clock_timestamp() END
    FROM official_generation_tasks WHERE id=$1 AND status='running' AND billing_status='reserved'
    ON CONFLICT (task_id,priority) DO UPDATE SET status=excluded.status
    WHERE official_image_attempts.provider_revision_id=excluded.provider_revision_id
      AND official_image_attempts.channel_fingerprint=excluded.channel_fingerprint
      AND official_image_attempts.image_api_protocol=excluded.image_api_protocol
      AND official_image_attempts.status=excluded.status
      AND official_image_attempts.reason IS NOT DISTINCT FROM excluded.reason
  `,
    [
      taskId,
      channel.priority,
      channel.providerRevisionId,
      fingerprint(channel),
      channel.imageApiProtocol,
      skip,
    ],
  );
  if (result.rowCount !== 1) throw new Error("Task is no longer running");
}

export async function finishAttempt(
  pool: DbPool,
  taskId: string,
  priority: number,
  status: number | null,
  failure: Failure | null,
  completedAt = new Date(),
) {
  await pool.query(
    `UPDATE official_image_attempts SET
    completed_at=greatest(started_at,$5::timestamptz), http_status=$3, reason=$4,
    status=CASE WHEN $4::text IS NULL THEN 'succeeded' ELSE 'failed' END
    WHERE task_id=$1 AND priority=$2 AND status='running'`,
    [taskId, priority, status, failure, completedAt],
  );
  // A lost acknowledgement may have already left this attempt terminal.
  // Never reopen or overwrite a terminal row.
}

// A process can disappear between settlement and a deferred log write.
// A success is inferable only for the last attempted channel with a delivered
// image. Never invent HTTP codes, and exclude unknown outcomes from cooldown.
export async function reconcileTerminalAttempts(pool: DbPool) {
  await pool.query(`
    WITH stranded AS (
      SELECT a.task_id,a.priority,t.completed_at,
        ((t.billing_status='captured' OR t.failure_category IS NOT DISTINCT FROM 'asset_upload')
         AND NOT EXISTS(SELECT 1 FROM official_image_attempts later
           WHERE later.task_id=a.task_id AND later.priority>a.priority AND later.status<>'skipped')) AS delivered
      FROM official_image_attempts a JOIN official_generation_tasks t ON t.id=a.task_id
      WHERE a.status='running' AND t.status IN ('succeeded','failed','canceled')
        AND t.completed_at < now()-interval '1 minute'
      LIMIT 100
    )
    UPDATE official_image_attempts a SET status=CASE WHEN s.delivered THEN 'succeeded' ELSE 'failed' END,
      reason=CASE WHEN s.delivered THEN NULL ELSE 'worker_interrupted' END,
      completed_at=greatest(a.started_at,s.completed_at)
    FROM stranded s WHERE a.task_id=s.task_id AND a.priority=s.priority AND a.status='running'
  `);
}
