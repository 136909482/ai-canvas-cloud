import type http from "node:http";
import { Type } from "@sinclair/typebox";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyRequest,
  FastifyReply,
} from "fastify";
import type { AssetLibraryListQuery } from "@ai-canvas-cloud/contracts";
import {
  ApiErrorResponseSchema,
  AssetLibraryItemsResponseSchema,
  AssetLibraryItemResponseSchema,
  UpdateAssetLibraryItemRequestSchema,
  AssetLibraryBatchRequestSchema,
  AssetLibraryBatchResponseSchema,
  AssetLibraryFoldersResponseSchema,
  AssetLibraryFolderResponseSchema,
  CreateAssetLibraryFolderRequestSchema,
  RenameAssetLibraryFolderRequestSchema,
} from "@ai-canvas-cloud/contracts/http-schema";
import type { AssetLibraryService } from "@ai-canvas-cloud/server/modules/assets";
import { AuthServiceError } from "@ai-canvas-cloud/server/modules/auth";
import type { ProjectActor } from "@ai-canvas-cloud/server/modules/projects";
import type { FastifyAuthContextAdapter } from "../authContext.js";
import { sendAuthError } from "../reply.js";

type App = FastifyInstance<
  http.Server,
  http.IncomingMessage,
  http.ServerResponse,
  FastifyBaseLogger,
  TypeBoxTypeProvider
>;
const errors = {
  400: ApiErrorResponseSchema,
  401: ApiErrorResponseSchema,
  403: ApiErrorResponseSchema,
  404: ApiErrorResponseSchema,
  409: ApiErrorResponseSchema,
  413: ApiErrorResponseSchema,
  429: ApiErrorResponseSchema,
  500: ApiErrorResponseSchema,
  503: ApiErrorResponseSchema,
};
const params = Type.Object(
  { id: Type.String() },
  { additionalProperties: false },
);
const emptyQuery = Type.Object({}, { additionalProperties: false });

export function registerAssetLibraryRoutes(
  app: App,
  options: {
    authContext: FastifyAuthContextAdapter;
    service: AssetLibraryService;
  },
) {
  const { service, authContext } = options;
  const onRequest = async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "no-store");
    try {
      await authContext.requireSession(request);
    } catch (error) {
      if (error instanceof AuthServiceError)
        return sendAuthError(reply, request.id, error);
      throw error;
    }
  };
  async function respond(
    request: FastifyRequest,
    reply: FastifyReply,
    status: number,
    action: (actor: ProjectActor) => Promise<unknown>,
  ) {
    try {
      const session = await authContext.requireSession(request);
      return reply.code(status).send(
        await action({
          userId: session.user.id,
          workspaceId: session.workspace.id,
        }),
      );
    } catch (error) {
      if (error instanceof AuthServiceError)
        return sendAuthError(reply, request.id, error);
      throw error;
    }
  }
  app.get(
    "/api/v1/asset-library/items",
    {
      onRequest,
      schema: {
        operationId: "listAssetLibraryItems",
        tags: ["assets"],
        querystring: Type.Object(
          {
            cursor: Type.Optional(Type.String()),
            limit: Type.Optional(Type.String()),
            search: Type.Optional(Type.String()),
            folderId: Type.Optional(Type.String()),
            favorite: Type.Optional(Type.String()),
            state: Type.Optional(Type.String()),
          },
          { additionalProperties: false },
        ),
        response: { 200: AssetLibraryItemsResponseSchema, ...errors },
      },
    },
    (request, reply) =>
      respond(request, reply, 200, (actor) => {
        const q = request.query;
        if (
          (q.favorite !== undefined &&
            q.favorite !== "true" &&
            q.favorite !== "false") ||
          (q.limit !== undefined && !/^[1-9]\d{0,2}$/.test(q.limit))
        ) {
          throw new AuthServiceError({
            statusCode: 400,
            apiCode: "VALIDATION_FAILED",
            message: "Invalid library filters",
          });
        }
        const query: AssetLibraryListQuery = {
          ...(q.cursor !== undefined ? { cursor: q.cursor } : {}),
          ...(q.limit !== undefined ? { limit: Number(q.limit) } : {}),
          ...(q.search !== undefined ? { search: q.search } : {}),
          ...(q.folderId !== undefined
            ? { folderId: q.folderId === "unclassified" ? null : q.folderId }
            : {}),
          ...(q.favorite !== undefined
            ? { favorite: q.favorite === "true" }
            : {}),
          ...(q.state !== undefined
            ? { state: q.state as "active" | "trash" }
            : {}),
        };
        return service.listItems(query, actor);
      }),
  );
  app.patch(
    "/api/v1/asset-library/items/:id",
    {
      onRequest,
      schema: {
        operationId: "updateAssetLibraryItem",
        tags: ["assets"],
        params,
        querystring: emptyQuery,
        body: UpdateAssetLibraryItemRequestSchema,
        response: { 200: AssetLibraryItemResponseSchema, ...errors },
      },
    },
    (request, reply) =>
      respond(request, reply, 200, (actor) =>
        service.updateItem(request.params.id, request.body, actor),
      ),
  );
  app.post(
    "/api/v1/asset-library/items/batch",
    {
      onRequest,
      schema: {
        operationId: "batchAssetLibraryItems",
        tags: ["assets"],
        querystring: emptyQuery,
        body: AssetLibraryBatchRequestSchema,
        response: { 200: AssetLibraryBatchResponseSchema, ...errors },
      },
    },
    (request, reply) =>
      respond(request, reply, 200, (actor) =>
        service.batch(request.body, actor),
      ),
  );
  app.get(
    "/api/v1/asset-library/folders",
    {
      onRequest,
      schema: {
        operationId: "listAssetLibraryFolders",
        tags: ["assets"],
        querystring: emptyQuery,
        response: { 200: AssetLibraryFoldersResponseSchema, ...errors },
      },
    },
    (request, reply) =>
      respond(request, reply, 200, (actor) => service.listFolders(actor)),
  );
  app.post(
    "/api/v1/asset-library/folders",
    {
      onRequest,
      schema: {
        operationId: "createAssetLibraryFolder",
        tags: ["assets"],
        querystring: emptyQuery,
        body: CreateAssetLibraryFolderRequestSchema,
        response: { 201: AssetLibraryFolderResponseSchema, ...errors },
      },
    },
    (request, reply) =>
      respond(request, reply, 201, (actor) =>
        service.createFolder(request.body, actor),
      ),
  );
  app.patch(
    "/api/v1/asset-library/folders/:id",
    {
      onRequest,
      schema: {
        operationId: "renameAssetLibraryFolder",
        tags: ["assets"],
        params,
        querystring: emptyQuery,
        body: RenameAssetLibraryFolderRequestSchema,
        response: { 200: AssetLibraryFolderResponseSchema, ...errors },
      },
    },
    (request, reply) =>
      respond(request, reply, 200, (actor) =>
        service.renameFolder(request.params.id, request.body, actor),
      ),
  );
  app.delete(
    "/api/v1/asset-library/folders/:id",
    {
      onRequest,
      schema: {
        operationId: "deleteAssetLibraryFolder",
        tags: ["assets"],
        params,
        querystring: emptyQuery,
        response: { 200: Type.Object({ ok: Type.Literal(true) }), ...errors },
      },
    },
    (request, reply) =>
      respond(request, reply, 200, (actor) =>
        service.deleteFolder(request.params.id, actor),
      ),
  );
}
