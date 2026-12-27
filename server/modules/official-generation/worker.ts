/* eslint-disable @typescript-eslint/no-explicit-any -- Provider JSON and SQL rows are validated before use. */
import { createHash } from "node:crypto";
import { preparePublicHttps } from "./publicHttps.js";
import sharp from "sharp";
import {
  extractGeminiImage,
  resolveOfficialImageParameterTemplate,
  type CreateOfficialImageTaskRequest,
} from "@ai-canvas-cloud/contracts";
import type { DbPool } from "../../db/postgres.js";
import { withTransaction } from "../../db/postgres.js";
import { enrollCompletedLibraryImages } from "../assets/libraryEnrollment.js";
import {
  assertWorkspaceStorageCapacity,
  lockWorkspaceStorageQuota,
  readWorkspaceStorageUsage,
} from "../workspaces/usage.js";
import {
  openSecret,
  type SecretEnvelope,
  type SecretKeyring,
} from "./crypto.js";
import {
  buildOfficialImageProviderRequest,
  fitsInputBudget,
  imageInputIds,
  INPUT_BYTE_LIMIT,
  officialImageEndpoint,
  supportsImageOptions,
  type ImageChannelSnapshot,
  type OfficialImageRequestSnapshot,
} from "./imageRequest.js";

import {
  ChannelFailure,
  checkProviderResponse,
  channelState,
  startAttempt,
  finishAttempt,
  reconcileTerminalAttempts,
} from "./imageAttempts.js";

const MAX_OUTPUT_BYTES = 12 * 1024 * 1024;
const CLAIM_TIMEOUT_MINUTES = 30;

interface WorkerStorage {
  getObjectBytes(input: {
    objectKey: string;
    maxBytes: number;
    signal?: AbortSignal;
  }): Promise<Uint8Array>;
  putObject(input: {
    objectKey: string;
    body: Buffer;
    mimeType: string;
    signal?: AbortSignal;
  }): Promise<void>;
  deleteObject(objectKey: string, signal?: AbortSignal): Promise<void>;
}

// Cancel the SDK request and also bound adapters that do not implement abort.
// Never race a settlement transaction against this timer.
async function boundedIO<T>(
  parent: AbortSignal | undefined,
  ms: number,
  operation: (signal: AbortSignal) => Promise<T>,
) {
  const limit = AbortSignal.timeout(ms);
  const signal = parent ? AbortSignal.any([parent, limit]) : limit;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    void Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return operation(signal);
      })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

interface ClaimedTask {
  id: string;
  workspace_id: string;
  project_id: string;
  user_id: string;
  model_public_name: string;
  upstream_model_id: string;
  resolution: "1K" | "2K" | "4K";
  price: number;
  operation_type: "generate" | "edit";
  request_envelope: SecretEnvelope;
  provider_revision_id: string;
  model_id: string;
}

function imageMime(bytes: Buffer) {
  if (
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  )
    return "image/webp";
  throw new Error("Provider returned an unsupported image format");
}

function extension(mimeType: string) {
  return mimeType === "image/jpeg"
    ? "jpg"
    : mimeType === "image/webp"
      ? "webp"
      : "png";
}

export async function validateImage(
  bytes: Buffer,
  resolution?: ClaimedTask["resolution"],
  ratio?: string,
) {
  const mimeType = imageMime(bytes);
  if (bytes.length > MAX_OUTPUT_BYTES) throw new Error("Image too large");
  const image = sharp(bytes, {
    failOn: "warning",
    limitInputPixels: 16 * 1024 * 1024,
  });
  const metadata = await image.metadata();
  if ("image/" + metadata.format !== mimeType || (metadata.pages ?? 1) > 1)
    throw new Error("Unexpected image format");
  // The square GPT 4K preset is 2880x2880. Check both axes to also
  // reject thin strips and small thumbnails with a large reported width.
  if (resolution) {
    const [long, short] = {
      "1K": [1024, 720],
      "2K": [1920, 1024],
      "4K": [2880, 2048],
    }[resolution] as [number, number];
    const longEdge = Math.max(metadata.width, metadata.height);
    const shortEdge = Math.min(metadata.width, metadata.height);
    const isWide4K =
      resolution === "4K" &&
      (ratio === "21:9" || ratio?.toLowerCase() === "auto") &&
      metadata.width >= metadata.height &&
      Math.abs(longEdge / shortEdge - 21 / 9) <= 0.1;
    if (isWide4K ? longEdge < 3840 : longEdge < long || shortEdge < short)
      throw new Error("Provider image below requested resolution");
  }
  // Metadata can survive a truncated file. Force full decode, retaining original bytes.
  await image.stats();
  return { bytes, mimeType };
}

export async function responseBytes(
  response: Response,
  limit = MAX_OUTPUT_BYTES,
) {
  if (!response.body) throw new Error("Empty response");
  const reader = response.body.getReader();
  try {
    const chunks: Uint8Array[] = [];
    let length = 0;
    if (Number(response.headers.get("content-length")) > limit)
      throw new Error("Response too large");
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) throw new Error("Response too large");
      if (value.byteLength) chunks.push(value);
    }
    if (!length) throw new Error("Empty response");
    return Buffer.concat(chunks, length);
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

async function downloadProviderImage(
  value: string,
  deadline: number,
  signal?: AbortSignal,
  resolution?: ClaimedTask["resolution"],
  ratio?: string,
) {
  const url = await boundedIO(signal, 10000, () =>
    preparePublicHttps(value),
  ).catch(() => {
    throw new ChannelFailure("download", "Provider image URL is not allowed");
  });
  // A result URL means the generation is already complete. Only retry GET.
  for (let i = 0; i < 2 && Date.now() < deadline; i++) {
    if (signal?.aborted) break;
    try {
      const timeout = AbortSignal.timeout(
        Math.max(1, Math.min(60_000, deadline - Date.now())),
      );
      const response = await url.request({
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        if (response.status < 500 && response.status !== 429) break;
        continue;
      }
      // A 200 can still contain HTML or a truncated image. Keep validation
      // inside the download retry boundary, including full image decoding.
      return await validateImage(
        await responseBytes(response),
        resolution,
        ratio,
      );
    } catch {
      // A transient failure must never trigger another billable POST.
    }
  }
  throw new ChannelFailure("download");
}

function decodeImage(value: string) {
  const data = value.replace(/^data:image\/[^;]+;base64,/i, "");
  if (data.length > Math.ceil(MAX_OUTPUT_BYTES / 3) * 4)
    throw new Error("Provider image exceeds maximum output size");
  const bytes = Buffer.from(data, "base64");
  if (bytes.length < 1 || bytes.length > MAX_OUTPUT_BYTES)
    throw new Error("Provider image size is invalid");
  return bytes;
}

function chatImage(payload: any): string | undefined {
  if (!Array.isArray(payload?.choices)) return;
  for (const choice of payload.choices) {
    const message = choice?.message;
    const images = Array.isArray(message?.images) ? message.images : [];
    const content = Array.isArray(message?.content)
      ? message.content
      : [message?.content];
    for (const part of [...images, ...content]) {
      const url =
        typeof part === "string"
          ? part
          : (part?.image_url?.url ??
            part?.image_url ??
            part?.url ??
            part?.image ??
            part?.text);
      if (typeof url !== "string") continue;
      const value = url.trim();
      if (/^(?:https:\/\/|data:image\/)[^\s]+$/i.test(value)) return value;
      const image = /!\[[^\]]*\]\(((?:https:\/\/|data:image\/)[^\s)]+)\)/i.exec(
        value,
      );
      if (image) return image[1];
    }
  }
}

function checkImageResponse(status: number, payload: any) {
  const pending =
    /^(?:accepted|queued|pending|submitted|running|processing|in[_ -]?progress|waiting)$/i;
  const failed = /^(?:failed|failure|error|rejected|cancel(?:ed|led))$/i;
  const nested = [
    payload?.data,
    payload?.data?.[0],
    payload?.result,
    payload?.output,
    payload?.task,
    payload?.job,
  ];
  const parts = [payload, ...nested].filter(Boolean);
  // Some relays attach a job ID and return 202 even for a rejected request.
  // Classify the failure before treating any identifier as acceptance.
  const rejected = parts.filter(
    (part) =>
      part.error ||
      part.success === false ||
      failed.test(String(part.status ?? "").trim()) ||
      failed.test(String(part.state ?? "").trim()),
  );
  checkProviderResponse(
    status,
    rejected.length && !payload?.error
      ? { ...payload, error: rejected }
      : payload,
  );
  if (status === 202) return true;
  const hasId = (value: unknown) =>
    (typeof value === "string" && value.trim() !== "") ||
    Number.isSafeInteger(value);
  return (
    nested.some((part) => hasId(part?.id)) ||
    parts.some(
      (part) =>
        [part.task_id, part.taskId, part.job_id, part.jobId].some(hasId) ||
        pending.test(String(part.status ?? "").trim()) ||
        pending.test(String(part.state ?? "").trim()),
    )
  );
}

async function readProviderOutput(
  response: Response,
  operation: ReturnType<typeof buildOfficialImageProviderRequest>["operation"],
  deadline = Date.now() + 60_000,
  signal?: AbortSignal,
  resolution?: ClaimedTask["resolution"],
  ratio?: string,
) {
  const body = await responseBytes(
    response,
    response.ok
      ? Math.ceil((MAX_OUTPUT_BYTES * 4) / 3) + 1024 * 1024
      : 64 * 1024,
  ).catch(() => {
    if (response.ok) throw new ChannelFailure("network");
    return null;
  });
  let payload: any;
  try {
    payload = body && JSON.parse(body.toString("utf8"));
  } catch {
    payload = { message: body?.toString("utf8") };
  }
  const accepted = checkImageResponse(response.status, payload);
  const inline = (value: string) => {
    const bytes = decodeImage(value);
    return resolution || accepted
      ? validateImage(bytes, resolution, ratio)
      : bytes;
  };
  try {
    if (operation === "generateContent")
      return await inline(extractGeminiImage(payload).data);
    if (operation === "chat") {
      const image = chatImage(payload);
      if (image)
        return /^data:image\//i.test(image)
          ? await inline(image)
          : await downloadProviderImage(
              image,
              deadline,
              signal,
              resolution,
              ratio,
            );
    }
    const item =
      payload?.data?.[0] ??
      payload?.output?.results?.[0] ??
      payload?.result ??
      payload?.data;
    const base64 = item?.b64_json ?? item?.base64 ?? item?.image_base64;
    if (typeof base64 === "string" && base64.length > 0)
      return await inline(base64);
    const url = item?.url ?? item?.image_url ?? payload?.url;
    if (typeof url === "string")
      return await downloadProviderImage(
        url,
        deadline,
        signal,
        resolution,
        ratio,
      );
    throw new Error("Provider response did not contain an image");
  } catch (error) {
    if (accepted && !(error instanceof ChannelFailure))
      throw new ChannelFailure("timeout");
    throw error;
  }
}

export async function parseProviderResult(
  ...args: Parameters<typeof readProviderOutput>
) {
  const result = await readProviderOutput(...args);
  return Buffer.isBuffer(result) ? result : result.bytes;
}

async function loadInputs(
  pool: DbPool,
  storage: WorkerStorage,
  task: ClaimedTask,
  request: CreateOfficialImageTaskRequest,
  signal: AbortSignal,
) {
  const ids = [...new Set(imageInputIds(request))];
  if (ids.length === 0)
    return new Map<string, { bytes: Buffer; mimeType: string }>();
  const rows = await pool.query<{
    id: string;
    object_key: string;
    byte_size: string;
    mime_type: string;
  }>(
    `
    SELECT id::text, object_key, mime_type, byte_size FROM assets
    WHERE workspace_id=$1 AND id=ANY($2::uuid[]) AND status='completed' AND deleted_at IS NULL
  `,
    [task.workspace_id, ids],
  );
  if (rows.rowCount !== ids.length || !fitsInputBudget(request, rows.rows))
    throw new Error("Official task input assets are no longer available");
  const output = new Map<string, { bytes: Buffer; mimeType: string }>();
  for (const row of rows.rows) {
    const bytes = await boundedIO(signal, 60000, (io) =>
      storage.getObjectBytes({
        objectKey: row.object_key,
        maxBytes: Math.min(Number(row.byte_size), INPUT_BYTE_LIMIT),
        signal: io,
      }),
    );
    if (bytes.byteLength !== Number(row.byte_size))
      throw new Error("Input asset size mismatch");
    output.set(row.id, {
      bytes: Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes),
      mimeType: row.mime_type,
    });
  }
  return output;
}

async function executeChannels(
  pool: DbPool,
  storage: WorkerStorage,
  keyring: SecretKeyring,
  task: ClaimedTask,
  record: typeof finishAttempt,
  signal: AbortSignal,
  logError?: () => void,
) {
  // Leave time for asset storage before an interrupted claim can be recovered.
  const deadline = Date.now() + 25 * 60_000;
  const request = openSecret<OfficialImageRequestSnapshot>(
    task.request_envelope,
    keyring,
  );
  request.inputAssetIds = request.inputAssetIds?.map((id) => id.toLowerCase());
  request.editAssetId = request.editAssetId?.toLowerCase();
  request.maskAssetId = request.maskAssetId?.toLowerCase();
  const inputs = await loadInputs(pool, storage, task, request, signal);
  // Requests queued before migration 0055 contain just the original binding.
  const channels: ImageChannelSnapshot[] = request.channels ?? [
    {
      priority: 1,
      providerRevisionId: task.provider_revision_id,
      upstreamModelId: task.upstream_model_id,
      imageApiProtocol: request.imageApiProtocol ?? "openai-images",
      parameterTemplate: resolveOfficialImageParameterTemplate(
        request.parameterTemplate,
        task.upstream_model_id,
        request.imageApiProtocol,
      ),
    },
  ];
  // Older single-channel requests stored the entire form, including unused
  // GPT controls. Preserve the template's historical omissions on replay.
  if (
    !request.channels &&
    channels[0] &&
    (channels[0].imageApiProtocol !== "openai-images" ||
      channels[0].parameterTemplate !== "gpt-image")
  ) {
    request.quality = "auto";
    request.background = "auto";
  }
  for (const channel of channels) {
    if (signal.aborted) break;
    if (!supportsImageOptions(channel, request)) continue;
    const state = await channelState(pool, task.model_id, channel);
    if (!state) continue;
    const skip =
      Date.now() >= deadline ? "deadline" : state.cooling ? "cooldown" : null;
    // Retrying bookkeeping is safe only before dispatch. A skipped channel
    // must not prevent trying the next one, even if its log cannot be saved.
    try {
      await startAttempt(pool, task.id, channel, skip);
    } catch {
      try {
        await startAttempt(pool, task.id, channel, skip);
      } catch {
        logError?.();
        if (!skip) throw new AttemptLogFailure();
      }
    }
    if (skip === "deadline") break;
    if (skip) continue;
    let status: number | null = null;
    let stage: "configuration" | "network" | "invalid_response" =
      "configuration";
    let image: Awaited<ReturnType<typeof validateImage>>;
    try {
      const { apiKey } = openSecret<{ apiKey: string }>(
        state.credential_envelope,
        keyring,
      );
      const providerRequest = buildOfficialImageProviderRequest({
        request: {
          ...request,
          imageApiProtocol: channel.imageApiProtocol,
          parameterTemplate: channel.parameterTemplate,
        },
        modelId: channel.upstreamModelId,
        inputs,
      });
      const requestUrl = await boundedIO(signal, 10000, () =>
        preparePublicHttps(
          officialImageEndpoint(
            state.base_url,
            providerRequest.operation,
            channel.upstreamModelId,
          ).toString(),
        ),
      );
      const google =
        providerRequest.operation === "generateContent" &&
        requestUrl.hostname === "generativelanguage.googleapis.com";
      if (signal.aborted || Date.now() >= deadline)
        throw new ChannelFailure("timeout");
      stage = "network";
      const response = await requestUrl.request({
        method: "POST",
        headers: {
          ...(google
            ? { "x-goog-api-key": apiKey }
            : { Authorization: `Bearer ${apiKey}` }),
          ...(providerRequest.contentType
            ? { "Content-Type": providerRequest.contentType }
            : {}),
        },
        body: providerRequest.body,
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(
            Math.max(1, Math.min(10 * 60_000, deadline - Date.now())),
          ),
        ]),
      });
      status = response.status;
      stage = "invalid_response";
      const result = await readProviderOutput(
        response,
        providerRequest.operation,
        deadline,
        signal,
        task.resolution,
        request.ratio,
      );
      image = Buffer.isBuffer(result)
        ? await validateImage(result, task.resolution, request.ratio)
        : result;
    } catch (error) {
      const cause =
        error instanceof Error
          ? (error.cause as { code?: string } | undefined)
          : undefined;
      const failedToConnect =
        stage === "network" &&
        [
          "ECONNREFUSED",
          "ENOTFOUND",
          "EAI_AGAIN",
          "ENETUNREACH",
          "EHOSTUNREACH",
          "UND_ERR_CONNECT_TIMEOUT",
        ].includes(cause?.code ?? "");
      const reason = failedToConnect
        ? "configuration"
        : error instanceof ChannelFailure
          ? error.reason
          : error instanceof Error &&
              ["TimeoutError", "AbortError"].includes(error.name)
            ? "timeout"
            : stage;
      await record(pool, task.id, channel.priority, status, reason);
      // After dispatch we cannot determine whether a disconnected relay charged us.
      if (
        [
          "safety",
          "invalid_request",
          "network",
          "timeout",
          "download",
        ].includes(reason)
      )
        break;
      continue;
    }
    await record(pool, task.id, channel.priority, status, null);
    return image;
  }
  return null;
}

class AttemptLogFailure extends Error {}

async function releaseTask(
  pool: DbPool,
  taskId: string,
  category: string,
  expected: "queued" | "running" | "expired" = "running",
) {
  await withTransaction(pool, async (client) => {
    const found = await client.query<{
      user_id: string;
      price: number;
      billing_status: string;
    }>(
      `
      SELECT user_id,price,billing_status FROM official_generation_tasks WHERE id=$1
      AND status=$2 AND ($3::boolean=false OR claimed_at < now()-($4::text || ' minutes')::interval)
      AND ($2<>'queued' OR NOT EXISTS(SELECT 1 FROM site_config_publications WHERE singleton_id=1 AND (config_json #>> '{features,officialGenerationEnabled}')::boolean))
      FOR UPDATE
    `,
      [
        taskId,
        expected === "queued" ? "queued" : "running",
        expected === "expired",
        CLAIM_TIMEOUT_MINUTES,
      ],
    );
    const task = found.rows[0];
    if (!task || task.billing_status !== "reserved") return;
    if (category === "worker_interrupted")
      await client.query(
        `UPDATE official_image_attempts SET status='failed',reason='worker_interrupted',completed_at=clock_timestamp()
      WHERE task_id=$1 AND status='running'`,
        [taskId],
      );
    const account = await client.query<any>(
      `
      UPDATE credit_accounts SET available_balance=available_balance+$2,
        reserved_balance=reserved_balance-$2,updated_at=now() WHERE user_id=$1
      RETURNING available_balance,reserved_balance
    `,
      [task.user_id, task.price],
    );
    await client.query(
      `UPDATE official_generation_tasks SET status='failed',billing_status='released',failure_category=$2,request_envelope=NULL,completed_at=now(),updated_at=now() WHERE id=$1`,
      [taskId, category],
    );
    await client.query(
      `INSERT INTO credit_ledger_entries (user_id,entry_type,available_delta,reserved_delta,available_balance,reserved_balance,reference_type,reference_id,public_note) VALUES ($1,'generation_release',$2,$3,$4,$5,'official_task',$6,'官方生成失败退回') ON CONFLICT DO NOTHING`,
      [
        task.user_id,
        task.price,
        -task.price,
        account.rows[0].available_balance,
        account.rows[0].reserved_balance,
        taskId,
      ],
    );
  });
}

async function claim(pool: DbPool) {
  return withTransaction(pool, async (client) => {
    const result = await client.query<ClaimedTask>(`
      SELECT t.id::text,t.workspace_id::text,t.project_id::text,t.user_id,
             t.model_public_name,t.upstream_model_id,t.resolution,t.price,
             t.operation_type,t.request_envelope,t.provider_revision_id,t.model_id
      FROM official_generation_tasks t
      WHERE t.status='queued' AND t.billing_status='reserved'
        AND EXISTS(SELECT 1 FROM site_config_publications WHERE singleton_id=1 AND (config_json #>> '{features,officialGenerationEnabled}')::boolean)
      ORDER BY t.created_at,t.id
      LIMIT 1 FOR UPDATE OF t SKIP LOCKED
    `);
    const row = result.rows[0];
    if (!row) return null;
    await client.query(
      `UPDATE official_generation_tasks SET status='running',claimed_at=now(),started_at=now(),updated_at=now() WHERE id=$1`,
      [row.id],
    );
    return row;
  });
}

export async function persistOfficialGenerationSuccess(
  pool: DbPool,
  storage: WorkerStorage,
  task: Pick<
    ClaimedTask,
    "id" | "workspace_id" | "project_id" | "user_id" | "price"
  >,
  bytes: Buffer,
) {
  return persistValidatedImage(pool, storage, task, await validateImage(bytes));
}
async function persistValidatedImage(
  pool: DbPool,
  storage: WorkerStorage,
  task: Parameters<typeof persistOfficialGenerationSuccess>[2],
  { bytes, mimeType }: Awaited<ReturnType<typeof validateImage>>,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const assetId = crypto.randomUUID();
  const objectKey = `workspaces/${task.workspace_id}/projects/${task.project_id}/generated/${new Date().toISOString().slice(0, 10)}/${assetId}.${extension(mimeType)}`;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await withTransaction(pool, async (client) => {
    await lockWorkspaceStorageQuota(client, task.workspace_id);
    assertWorkspaceStorageCapacity(
      await readWorkspaceStorageUsage(client, task.workspace_id),
      bytes.length,
    );
    await client.query(
      `INSERT INTO assets (id,workspace_id,origin_project_id,created_by_user_id,object_key,original_file_name,mime_type,byte_size,sha256,asset_kind,status,library_purpose) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'generated','pending','image')`,
      [
        assetId,
        task.workspace_id,
        task.project_id,
        task.user_id,
        objectKey,
        `official-${task.id}.${extension(mimeType)}`,
        mimeType,
        bytes.length,
        sha256,
      ],
    );
  });
  try {
    const upload = () =>
      boundedIO(signal, 60000, (io) =>
        storage.putObject({ objectKey, body: bytes, mimeType, signal: io }),
      );
    // Same key, same bytes. A transient storage failure must never regenerate.
    await upload().catch(upload);
    await withTransaction(pool, async (client) => {
      await lockWorkspaceStorageQuota(client, task.workspace_id);
      const locked = await client.query<any>(
        `SELECT billing_status FROM official_generation_tasks WHERE id=$1 FOR UPDATE`,
        [task.id],
      );
      if (locked.rows[0]?.billing_status !== "reserved")
        throw new Error("Official task was already settled");
      const completed = await client.query(
        `UPDATE assets SET status='completed',updated_at=now() WHERE id=$1 AND status='pending' AND deleted_at IS NULL`,
        [assetId],
      );
      if (completed.rowCount !== 1)
        throw new Error("Generated asset is no longer pending");
      await enrollCompletedLibraryImages(client, task.workspace_id, [assetId]);
      const account = await client.query<any>(
        `UPDATE credit_accounts SET reserved_balance=reserved_balance-$2,updated_at=now() WHERE user_id=$1 RETURNING available_balance,reserved_balance`,
        [task.user_id, task.price],
      );
      await client.query(
        `UPDATE official_generation_tasks SET status='succeeded',billing_status='captured',request_envelope=NULL,result_asset_id=$2,result_protected_until=now()+interval '30 days',completed_at=now(),updated_at=now() WHERE id=$1`,
        [task.id, assetId],
      );
      await client.query(
        `INSERT INTO credit_ledger_entries (user_id,entry_type,available_delta,reserved_delta,available_balance,reserved_balance,reference_type,reference_id,public_note) VALUES ($1,'generation_capture',0,$2,$3,$4,'official_task',$5,'官方生成扣除')`,
        [
          task.user_id,
          -task.price,
          account.rows[0].available_balance,
          account.rows[0].reserved_balance,
          task.id,
        ],
      );
    });
  } catch (error) {
    // COMMIT may have succeeded even if its acknowledgement was lost. The
    // conditional UPDATE waits for that transaction. Never delete on uncertainty.
    const abandoned = await pool.query(
      `UPDATE assets SET status='failed',deleted_at=now(),quota_released_at=now(),updated_at=now()
       WHERE id=$1 AND status='pending' RETURNING id`,
      [assetId],
    );
    if (abandoned.rowCount === 1) {
      await boundedIO(signal, 5000, (io) =>
        storage.deleteObject(objectKey, io),
      ).catch(() => undefined);
    } else {
      const settled = await pool.query(
        `SELECT 1 FROM official_generation_tasks WHERE id=$1 AND result_asset_id=$2 AND billing_status='captured'`,
        [task.id, assetId],
      );
      if (settled.rowCount === 1) return;
    }
    throw error;
  }
}

export function createOfficialGenerationWorker(options: {
  pool: DbPool;
  storage: WorkerStorage;
  keyring: SecretKeyring;
  intervalMs?: number;
  onPollError?: () => void;
  onAttemptLogError?: () => void;
}) {
  let timer: NodeJS.Timeout | null = null;
  const active = new Set<Promise<boolean>>();
  const memoryLimit = process.constrainedMemory?.() || 0;
  const concurrency =
    memoryLimit > 0 && memoryLimit < 640 * 1024 * 1024 ? 1 : 2;
  let stopping = false;
  let shutdown = new AbortController();
  let pollFailed = false;
  async function releaseQueuedWhenDisabled() {
    const enabled = await options.pool.query<{ enabled: boolean }>(`
      SELECT COALESCE((config_json #>> '{features,officialGenerationEnabled}')::boolean,false) AS enabled
      FROM site_config_publications WHERE singleton_id=1
    `);
    if (enabled.rows[0]?.enabled === true) return true;
    const queued = await options.pool.query<{ id: string }>(`
      SELECT id::text FROM official_generation_tasks WHERE status='queued' ORDER BY created_at,id LIMIT 100
    `);
    for (const row of queued.rows)
      await releaseTask(options.pool, row.id, "configuration", "queued");
    return false;
  }
  let nextRecovery = 0;
  async function recoverInterrupted() {
    if (Date.now() < nextRecovery) return;
    const rows = await options.pool.query<{ id: string }>(
      `
      SELECT id::text FROM official_generation_tasks
      WHERE status='running' AND claimed_at < now()-($1::text || ' minutes')::interval
    `,
      [CLAIM_TIMEOUT_MINUTES],
    );
    for (const row of rows.rows)
      await releaseTask(options.pool, row.id, "worker_interrupted", "expired");
    await reconcileTerminalAttempts(options.pool).catch(() =>
      options.onAttemptLogError?.(),
    );
    nextRecovery = Date.now() + 60_000;
  }
  async function processNext() {
    await recoverInterrupted();
    if (!(await releaseQueuedWhenDisabled()) || stopping) return false;
    const task = await claim(options.pool);
    if (!task) return false;
    const lease = new AbortController();
    const signal = AbortSignal.any([
      shutdown.signal,
      lease.signal,
      AbortSignal.timeout(28 * 60_000),
    ]);
    const heartbeat = setInterval(() => {
      if (signal.aborted) return;
      void options.pool
        .query(
          "UPDATE official_generation_tasks SET claimed_at=now() WHERE id=$1 AND status='running' AND billing_status='reserved'",
          [task.id],
        )
        .then((result) => {
          if (result.rowCount !== 1) lease.abort();
        })
        .catch(() => options.onPollError?.());
    }, 5 * 60_000);
    heartbeat.unref();
    // Retain bounded metadata only. Retry the log, never the generation.
    const deferred: Parameters<typeof finishAttempt>[] = [];
    const record: typeof finishAttempt = async (...args) => {
      args[5] = new Date();
      try {
        await finishAttempt(...args);
      } catch {
        deferred.push(args);
      }
    };
    let failure = "configuration";
    try {
      const image = await executeChannels(
        options.pool,
        options.storage,
        options.keyring,
        task,
        record,
        signal,
        options.onAttemptLogError,
      );
      if (!image) {
        await releaseTask(options.pool, task.id, "upstream");
        return true;
      }
      failure = "asset_upload";
      await persistValidatedImage(
        options.pool,
        options.storage,
        task,
        image,
        signal,
      );
    } catch (error) {
      await releaseTask(
        options.pool,
        task.id,
        error instanceof AttemptLogFailure
          ? "unknown"
          : signal.aborted
            ? "worker_interrupted"
            : failure,
      );
    } finally {
      clearInterval(heartbeat);
      for (const args of deferred)
        await finishAttempt(...args).catch(() => options.onAttemptLogError?.());
    }
    return true;
  }
  async function runOnce() {
    if (stopping || active.size >= concurrency) return false;
    const job = processNext();
    active.add(job);
    try {
      return await job;
    } finally {
      active.delete(job);
    }
  }
  function poll() {
    if (stopping || active.size >= concurrency) return;
    void runOnce().then(
      () => {
        pollFailed = false;
      },
      () => {
        if (pollFailed) return;
        pollFailed = true;
        options.onPollError?.();
      },
    );
  }
  return {
    runOnce,
    async start() {
      if (timer) return;
      stopping = false;
      shutdown = new AbortController();
      await recoverInterrupted();
      if (stopping || timer) return;
      timer = setInterval(poll, options.intervalMs ?? 1_000);
      timer.unref();
      poll();
    },
    async stop(graceMs = 20_000) {
      stopping = true;
      if (timer) clearInterval(timer);
      timer = null;
      const abort = setTimeout(() => shutdown.abort(), graceMs);
      try {
        await Promise.allSettled([...active]);
      } finally {
        clearTimeout(abort);
      }
    },
  };
}
