import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  SystemUpdateRequestResponse,
  SystemUpdateRecord,
  SystemRelease,
  SystemUpdateState,
  SystemUpdateStatusResponse,
} from "@ai-canvas-cloud/contracts";
import type { AdminService } from "./service.js";
import { AdminAccessError } from "./security.js";
import type { AdminRequestContext } from "./types.js";

const REPOSITORY_PATTERN =
  /^[a-z0-9](?:[a-z0-9._-]{0,126})\/[a-z0-9](?:[a-z0-9._-]{0,126})$/;
const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const REQUEST_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UPDATE_STATES = new Set<SystemUpdateState>([
  "idle",
  "queued",
  "running",
  "succeeded",
  "failed",
]);

interface SystemUpdateServiceOptions {
  adminService: Pick<AdminService, "requirePermission" | "appendAuditEvent">;
  directory?: string;
  repository?: string;
  currentImage?: string;
  registryOrigin?: string;
  fetch?: typeof globalThis.fetch;
  now?: () => Date;
}

export interface SystemUpdateService {
  getStatus(context: AdminRequestContext): Promise<SystemUpdateStatusResponse>;
  history(
    context: AdminRequestContext,
  ): Promise<{ items: SystemUpdateRecord[] }>;
  requestUpdate(
    context: AdminRequestContext,
    rollback?: boolean,
  ): Promise<SystemUpdateRequestResponse>;
}

function digestFromImage(image: string | undefined) {
  const digest = image?.split("@").at(-1)?.trim() ?? "";
  return DIGEST_PATTERN.test(digest) ? digest : null;
}

function bearerChallenge(header: string | null) {
  if (!header?.match(/^Bearer\s/i)) return null;
  const values = new Map<string, string>();
  for (const match of header.matchAll(/([a-z]+)="([^"]*)"/gi)) {
    values.set(match[1].toLowerCase(), match[2]);
  }
  const realm = values.get("realm");
  const service = values.get("service");
  const scope = values.get("scope");
  return realm && service && scope ? { realm, service, scope } : null;
}

function parseStatusFile(text: string): {
  state: SystemUpdateState;
  requestId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  message: string | null;
} {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    values.set(line.slice(0, separator), line.slice(separator + 1));
  }
  const rawState = values.get("STATE") ?? "idle";
  const state = UPDATE_STATES.has(rawState as SystemUpdateState)
    ? (rawState as SystemUpdateState)
    : "failed";
  const requestId = values.get("REQUEST_ID") ?? "";
  return {
    state,
    requestId: REQUEST_ID_PATTERN.test(requestId) ? requestId : null,
    startedAt: values.get("STARTED_AT") || null,
    finishedAt: values.get("FINISHED_AT") || null,
    message: (values.get("MESSAGE") || "").slice(0, 160) || null,
  };
}

function unavailableStatus(checkedAt: string): SystemUpdateStatusResponse {
  return {
    enabled: false,
    state: "idle",
    updateAvailable: false,
    currentDigest: null,
    latestDigest: null,
    requestId: null,
    startedAt: null,
    finishedAt: null,
    message: null,
    checkedAt,
  };
}

export function createSystemUpdateService(
  options: SystemUpdateServiceOptions,
): SystemUpdateService {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const now = options.now ?? (() => new Date());
  const directory = options.directory?.trim();
  const repository = options.repository?.trim().toLowerCase();
  const registryOrigin = options.registryOrigin?.trim();
  const currentDigest = digestFromImage(options.currentImage);
  const enabled = Boolean(
    directory &&
    repository &&
    REPOSITORY_PATTERN.test(repository) &&
    currentDigest,
  );

  async function requireAccess(context: AdminRequestContext) {
    return options.adminService.requirePermission(
      context,
      "system_update.write",
    );
  }

  async function latestDigest() {
    if (!repository) return null;
    if (registryOrigin) {
      const manifestUrl = `${registryOrigin}/v2/${repository}/manifests/stable`;
      const manifestHeaders = {
        accept: [
          "application/vnd.oci.image.index.v1+json",
          "application/vnd.oci.image.manifest.v1+json",
          "application/vnd.docker.distribution.manifest.list.v2+json",
          "application/vnd.docker.distribution.manifest.v2+json",
        ].join(", "),
      };
      let response = await fetchImpl(manifestUrl, {
        headers: manifestHeaders,
        signal: AbortSignal.timeout(8_000),
      });
      if (response.status === 401) {
        const challenge = bearerChallenge(
          response.headers.get("www-authenticate"),
        );
        if (!challenge)
          throw new Error("Registry returned an invalid challenge");
        const tokenUrl = new URL(challenge.realm);
        if (
          tokenUrl.origin !== registryOrigin ||
          tokenUrl.protocol !== "https:" ||
          tokenUrl.username ||
          tokenUrl.password
        ) {
          throw new Error("Registry authentication must remain same-origin");
        }
        tokenUrl.searchParams.set("service", challenge.service);
        tokenUrl.searchParams.set("scope", challenge.scope);
        const tokenResponse = await fetchImpl(tokenUrl, {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(8_000),
        });
        if (!tokenResponse.ok)
          throw new Error("Registry token service returned an error");
        const tokenBody = (await tokenResponse.json()) as {
          token?: unknown;
          access_token?: unknown;
        };
        const token = tokenBody.token ?? tokenBody.access_token;
        if (typeof token !== "string" || token.length === 0)
          throw new Error("Registry token service returned an invalid token");
        response = await fetchImpl(manifestUrl, {
          headers: { ...manifestHeaders, authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8_000),
        });
      }
      if (!response.ok)
        throw new Error("Registry returned a non-success response");
      const digest = response.headers.get("docker-content-digest") ?? "";
      if (!DIGEST_PATTERN.test(digest))
        throw new Error("Registry returned an invalid image digest");
      return digest;
    }
    const [namespace, name] = repository.split("/");
    const response = await fetchImpl(
      `https://hub.docker.com/v2/repositories/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/tags/stable`,
      {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!response.ok)
      throw new Error("Docker Hub returned a non-success response");
    const body = (await response.json()) as { digest?: unknown };
    if (typeof body.digest !== "string" || !DIGEST_PATTERN.test(body.digest)) {
      throw new Error("Docker Hub returned an invalid image digest");
    }
    return body.digest;
  }

  async function readOptional(path: string) {
    if (!directory) return "";
    try {
      return await readFile(join(directory, path), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
      throw error;
    }
  }

  async function readState<T>(file: string): Promise<T | null> {
    const data = await readOptional("state/" + file + ".json");
    return data ? (JSON.parse(data) as T) : null;
  }

  async function localStatus() {
    const requestId = (await readOptional("request")).trim().split(" ")[0];
    const status = parseStatusFile(
      (await readOptional("state/status.env")) ||
        (await readOptional("status.env")),
    );
    if (REQUEST_ID_PATTERN.test(requestId) && requestId !== status.requestId) {
      return { ...parseStatusFile(""), state: "queued" as const, requestId };
    }
    return status;
  }

  async function getStatus(context: AdminRequestContext, offline = false) {
    await requireAccess(context);
    const checkedAt = now().toISOString();
    if (!enabled) return unavailableStatus(checkedAt);
    try {
      const [status, installed, candidate, progress] = await Promise.all([
        localStatus(),
        readState<{ current: SystemRelease; previous: SystemRelease | null }>(
          "installed",
        ),
        readState<SystemRelease>("candidate"),
        readState<{ requestId: string; phase: string }>("phase"),
      ]);
      const busy = status.state === "queued" || status.state === "running";
      const latest =
        offline || busy
          ? (candidate?.digest ?? null)
          : await latestDigest().catch((error) => {
              if (installed?.previous) return null;
              throw error;
            });
      const active = installed?.current.digest ?? currentDigest;
      const phase =
        progress?.requestId === status.requestId ? progress?.phase : null;
      return {
        ...status,
        enabled: true,
        checkedAt,
        currentDigest: active,
        latestDigest: latest,
        current: installed?.current ?? null,
        candidate: candidate?.digest === latest ? candidate : null,
        phase: busy ? phase || "download" : phase,
        durationSeconds: status.startedAt
          ? Math.max(
              0,
              Math.round(
                (Date.parse(status.finishedAt ?? checkedAt) -
                  Date.parse(status.startedAt)) /
                  1000,
              ),
            )
          : null,
        updateAvailable: !busy && !!latest && latest !== active,
        rollbackAvailable: !busy && !!installed?.previous,
      };
    } catch {
      throw new AdminAccessError(
        503,
        "SYSTEM_UPDATE_CHECK_FAILED",
        "Unable to check the release registry",
      );
    }
  }

  return {
    getStatus,
    async history(context) {
      await requireAccess(context);
      return {
        items: ((await readState<SystemUpdateRecord[]>("history")) ?? []).slice(
          0,
          30,
        ),
      };
    },
    async requestUpdate(context, rollback = false) {
      const session = await requireAccess(context);
      const status = await getStatus(context, rollback);
      if (!status.enabled || !directory) {
        throw new AdminAccessError(
          503,
          "SYSTEM_UPDATE_UNAVAILABLE",
          "System updates are unavailable on this deployment",
        );
      }
      if (status.state === "queued" || status.state === "running") {
        throw new AdminAccessError(
          409,
          "SYSTEM_UPDATE_IN_PROGRESS",
          "A system update is already in progress",
        );
      }
      if (rollback ? !status.rollbackAvailable : !status.updateAvailable) {
        throw new AdminAccessError(
          409,
          "SYSTEM_UPDATE_UNAVAILABLE",
          "No system update is available",
        );
      }

      const requestId = randomUUID();
      await mkdir(directory, { recursive: true, mode: 0o770 });
      const requestPath = join(directory, "request");
      const temporary = join(directory, "." + requestId);
      const command = rollback ? "rollback" : "update";
      const target = rollback ? status.currentDigest : status.latestDigest;
      try {
        await writeFile(
          temporary,
          [requestId, command, target].join(" ") + "\n",
          {
            encoding: "utf8",
            mode: 0o640,
            flag: "wx",
          },
        );
        await link(temporary, requestPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
          throw new AdminAccessError(
            409,
            "SYSTEM_UPDATE_IN_PROGRESS",
            "A system update is already queued",
          );
        }
        throw error;
      } finally {
        await unlink(temporary).catch(() => {});
      }
      await options.adminService.appendAuditEvent({
        actor: session.admin,
        action: rollback ? "system_update.rollback" : "system_update.request",
        targetType: "deployment",
        targetId: requestId,
        result: "success",
        requestId: context.requestId,
        ipAddress: context.ipAddress,
        userAgent: context.userAgent,
        after: { requestId, command, expectedDigest: target },
      });
      return { accepted: true, requestId, state: "queued" };
    },
  };
}

export function createUnavailableSystemUpdateService(
  adminService: Pick<AdminService, "requirePermission">,
): SystemUpdateService {
  return {
    async getStatus(context) {
      await adminService.requirePermission(context, "system_update.write");
      return unavailableStatus(new Date().toISOString());
    },
    async history(context) {
      await adminService.requirePermission(context, "system_update.write");
      return { items: [] };
    },
    async requestUpdate(context) {
      await adminService.requirePermission(context, "system_update.write");
      throw new AdminAccessError(
        503,
        "SYSTEM_UPDATE_UNAVAILABLE",
        "System updates are unavailable on this deployment",
      );
    },
  };
}
