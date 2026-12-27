import { once } from "node:events";
import { Type } from "@sinclair/typebox";
import {
  ChatStreamBodySchema,
  OfficialChatModelsResponseSchema,
  OfficialChatResponseSchema,
  CreateOfficialChatRequestSchema,
} from "@ai-canvas-cloud/contracts/official-generation-http-schema";
import { ApiErrorResponseSchema } from "@ai-canvas-cloud/contracts/http-schema";
import { AuthServiceError } from "@ai-canvas-cloud/server/modules/auth";
import type { OfficialChatService } from "@ai-canvas-cloud/server/modules/official-generation";
import type { FastifyAuthContextAdapter } from "../authContext.js";
import { sendAuthError } from "../reply.js";
import type { registerOfficialGenerationRoutes } from "./officialGeneration.js";

export function registerOfficialChatRoutes(
  app: Parameters<typeof registerOfficialGenerationRoutes>[0],
  options: {
    authContext: FastifyAuthContextAdapter;
    service: OfficialChatService;
  },
) {
  const response = {
    200: OfficialChatResponseSchema,
    400: ApiErrorResponseSchema,
    401: ApiErrorResponseSchema,
    403: ApiErrorResponseSchema,
    404: ApiErrorResponseSchema,
    409: ApiErrorResponseSchema,
    429: ApiErrorResponseSchema,
    503: ApiErrorResponseSchema,
  };
  const params = Type.Object(
    { id: Type.String({ format: "uuid" }) },
    { additionalProperties: false },
  );
  const actor = async (
    request: Parameters<FastifyAuthContextAdapter["requireSession"]>[0],
  ) => {
    const session = await options.authContext.requireSession(request);
    return { userId: session.user.id, workspaceId: session.workspace.id };
  };
  const guard = async (
    request: { id: string },
    reply: Parameters<typeof sendAuthError>[0],
    operation: () => Promise<unknown>,
  ) => {
    try {
      await operation();
    } catch (error) {
      if (error instanceof AuthServiceError) {
        sendAuthError(reply, request.id, error);
        return;
      }
      throw error;
    }
  };
  app.get(
    "/api/v1/official-chat-models",
    {
      schema: {
        operationId: "listOfficialChatModels",
        tags: ["official-generation"],
        response: { ...response, 200: OfficialChatModelsResponseSchema },
      },
    },
    (request, reply) =>
      guard(request, reply, async () =>
        reply.send(await options.service.listModels(await actor(request))),
      ),
  );
  app.post(
    "/api/v1/official-chat-requests",
    {
      schema: {
        operationId: "createOfficialChatRequest",
        tags: ["official-generation"],
        body: CreateOfficialChatRequestSchema,
        response,
      },
    },
    (request, reply) =>
      guard(request, reply, async () =>
        reply.send(
          await options.service.create(request.body, await actor(request)),
        ),
      ),
  );
  app.get(
    "/api/v1/official-chat-requests/:id",
    {
      schema: {
        operationId: "getOfficialChatRequest",
        tags: ["official-generation"],
        params,
        response,
      },
    },
    (request, reply) =>
      guard(request, reply, async () =>
        reply.send(
          await options.service.get(request.params.id, await actor(request)),
        ),
      ),
  );
  app.post(
    "/api/v1/official-chat-requests/:id/cancel",
    {
      schema: {
        operationId: "cancelOfficialChatRequest",
        tags: ["official-generation"],
        params,
        response,
      },
    },
    (request, reply) =>
      guard(request, reply, async () =>
        reply.send(
          await options.service.cancel(request.params.id, await actor(request)),
        ),
      ),
  );
  app.post(
    "/api/v1/official-chat-requests/:id/stream",
    {
      bodyLimit: 1024 * 1024,
      schema: {
        operationId: "streamOfficialChatRequest",
        tags: ["official-generation"],
        params,
        body: ChatStreamBodySchema,
        response,
      },
    },
    (request, reply) =>
      guard(request, reply, async () => {
        const current = await actor(request);
        const original = await options.service.get(request.params.id, current);
        if (original.request.status !== "ready")
          throw new AuthServiceError({
            statusCode: 409,
            apiCode: "OFFICIAL_TASK_STATE_INVALID",
            message: "请求已执行，请查询原状态",
          });
        const controller = new AbortController();
        const disconnected = () => controller.abort();
        reply.raw.on("close", disconnected);
        reply.hijack();
        reply.raw.writeHead(200, {
          ...Object.fromEntries(
            Object.entries(reply.getHeaders())
              .filter((entry) => entry[1] !== undefined)
              .map(([key, value]) => [
                key,
                typeof value === "number" ? String(value) : value,
              ]),
          ),
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store",
          "x-accel-buffering": "no",
        });
        const heartbeat = setInterval(() => {
          if (!reply.raw.destroyed) reply.raw.write(": heartbeat\n\n");
        }, 15_000);
        heartbeat.unref();
        const emit = async (event: unknown) => {
          if (reply.raw.destroyed) throw new Error("Stream closed");
          if (!reply.raw.write(`data: ${JSON.stringify(event)}\n\n`))
            await once(reply.raw, "drain", { signal: controller.signal });
        };
        try {
          await options.service.stream(
            request.params.id,
            request.body.messages,
            current,
            controller.signal,
            emit,
          );
        } catch {
          await emit({
            type: "error",
            message: "请求未能执行，请查询原状态后重试。",
          }).catch(() => undefined);
        } finally {
          clearInterval(heartbeat);
          reply.raw.off("close", disconnected);
          reply.raw.end();
        }
      }),
  );
}
