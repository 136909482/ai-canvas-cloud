import {
  AdminErrorResponseSchema,
  AdminJsonObjectSchema,
  AdminRequestBodySchema,
} from "@ai-canvas-cloud/contracts/admin-http-schema";
import { Type } from "@sinclair/typebox";
import {
  AdminCreateOfficialProviderRequestSchema,
  AdminDeleteOfficialModelRequestSchema,
  AdminUpdateOfficialProviderRequestSchema,
  AdminUpsertOfficialModelRequestSchema,
  AdminUpdateOfficialModelRequestSchema,
} from "@ai-canvas-cloud/contracts/official-generation-http-schema";
import type {
  AdminImageTaskQuery,
  AdminUpdateOfficialProviderRequest,
  AdminCreateRedemptionBatchRequest,
  AdminCreditAdjustmentRequest,
  AdminUpdateCreditSettingsRequest,
  AdminUpsertOfficialModelRequest,
  AdminUpdateOfficialModelRequest,
} from "@ai-canvas-cloud/contracts";
import type { AdminOfficialGenerationService } from "@ai-canvas-cloud/server/modules/admin";
import type { AdminApiConfig } from "../../config.js";
import { adminOperation, adminRequestContext, bodyRecord } from "../helpers.js";
import type { AdminFastifyInstance } from "../types.js";

const responses = {
  200: AdminJsonObjectSchema,
  201: AdminJsonObjectSchema,
  400: AdminErrorResponseSchema,
  401: AdminErrorResponseSchema,
  403: AdminErrorResponseSchema,
  404: AdminErrorResponseSchema,
  409: AdminErrorResponseSchema,
  500: AdminErrorResponseSchema,
};
const PathIdSchema = Type.Object(
  { id: Type.String({ minLength: 1, maxLength: 128 }) },
  { additionalProperties: false },
);

const ProviderIdSchema = Type.Object(
  { id: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);

export function registerAdminOfficialGenerationRoutes(
  app: AdminFastifyInstance,
  options: { config: AdminApiConfig; service: AdminOfficialGenerationService },
) {
  const context = (request: Parameters<typeof adminRequestContext>[0]) =>
    adminRequestContext(request, options.config);
  app.get(
    "/admin/v1/official-image-tasks",
    {
      schema: {
        operationId: adminOperation("listAdminOfficialImageTasks"),
        tags: ["official-generation"],
        querystring: Type.Object(
          {
            page: Type.Optional(
              Type.String({ pattern: "^(?:[1-9][0-9]{0,3}|10000)$" }),
            ),
            keyword: Type.Optional(Type.String({ maxLength: 120 })),
            detailId: Type.Optional(Type.String({ format: "uuid" })),
            status: Type.Optional(
              Type.String({
                enum: ["queued", "running", "succeeded", "failed", "canceled"],
              }),
            ),
            skipTotal: Type.Optional(Type.String({ enum: ["true", "false"] })),
            withFailures: Type.Optional(
              Type.String({ enum: ["true", "false"] }),
            ),
          },
          { additionalProperties: false },
        ),
        response: responses,
      },
    },
    async (request) => {
      const { page, keyword, status, withFailures, skipTotal } = request.query;
      return options.service.listImageTasks(
        {
          page: Number(page ?? 1),
          detailId: request.query.detailId,
          keyword,
          status: status as AdminImageTaskQuery["status"],
          withFailures: withFailures === "true",
          skipTotal: skipTotal === "true",
        },
        context(request),
      );
    },
  );
  const get = [
    [
      "/admin/v1/official-providers",
      "listAdminOfficialProviders",
      "listProviders",
    ],
    ["/admin/v1/official-models", "listAdminOfficialModels", "listModels"],
    [
      "/admin/v1/credit-settings",
      "getAdminCreditSettings",
      "getCreditSettings",
    ],
    [
      "/admin/v1/redemption-code-batches",
      "listAdminRedemptionBatches",
      "listRedemptionBatches",
    ],
  ] as const;
  for (const [path, operationId, method] of get) {
    app.get(
      path,
      {
        schema: {
          operationId: adminOperation(operationId),
          tags: ["official-generation"],
          response: responses,
        },
      },
      async (request) => options.service[method](context(request)),
    );
  }

  app.post(
    "/admin/v1/official-providers",
    {
      bodyLimit: 16 * 1024,
      schema: {
        operationId: adminOperation("createAdminOfficialProvider"),
        tags: ["official-generation"],
        body: AdminCreateOfficialProviderRequestSchema,
        response: responses,
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          await options.service.createProvider(request.body, context(request)),
        ),
  );
  app.post(
    "/admin/v1/official-providers/:id",
    {
      bodyLimit: 16 * 1024,
      schema: {
        operationId: adminOperation("updateAdminOfficialProvider"),
        tags: ["official-generation"],
        params: ProviderIdSchema,
        body: AdminUpdateOfficialProviderRequestSchema,
        response: responses,
      },
    },
    async (request) =>
      options.service.updateProvider(
        request.params.id,
        request.body as AdminUpdateOfficialProviderRequest,
        context(request),
      ),
  );
  for (const [action, operationId] of [
    ["enable", "enableAdminOfficialProvider"],
    ["disable", "disableAdminOfficialProvider"],
    ["delete", "deleteAdminOfficialProvider"],
  ] as const) {
    app.post(
      `/admin/v1/official-providers/:id/${action}`,
      {
        bodyLimit: 1024,
        schema: {
          operationId: adminOperation(operationId),
          tags: ["official-generation"],
          params: ProviderIdSchema,
          body: Type.Object({}, { additionalProperties: false }),
          response: responses,
        },
      },
      async (request) =>
        action === "delete"
          ? options.service.deleteProvider(request.params.id, context(request))
          : options.service.setProviderEnabled(
              request.params.id,
              action === "enable",
              context(request),
            ),
    );
  }
  app.get(
    "/admin/v1/official-providers/:id/models",
    {
      schema: {
        operationId: adminOperation("listAdminOfficialProviderModels"),
        tags: ["official-generation"],
        params: ProviderIdSchema,
        response: responses,
      },
    },
    async (request) =>
      options.service.listProviderModels(request.params.id, context(request)),
  );
  app.post(
    "/admin/v1/official-providers/:id/test",
    {
      schema: {
        operationId: adminOperation("testAdminOfficialProvider"),
        tags: ["official-generation"],
        params: ProviderIdSchema,
        response: responses,
      },
    },
    async (request) =>
      options.service.testProvider(request.params.id, context(request)),
  );

  app.post(
    "/admin/v1/official-models",
    {
      bodyLimit: 16 * 1024,
      schema: {
        operationId: adminOperation("createAdminOfficialModel"),
        tags: ["official-generation"],
        body: AdminUpsertOfficialModelRequestSchema,
        response: responses,
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          await options.service.createModel(
            bodyRecord(
              request.body,
            ) as unknown as AdminUpsertOfficialModelRequest,
            context(request),
          ),
        ),
  );
  app.post(
    "/admin/v1/official-models/:id",
    {
      bodyLimit: 16 * 1024,
      schema: {
        operationId: adminOperation("updateAdminOfficialModel"),
        tags: ["official-generation"],
        params: PathIdSchema,
        body: AdminUpdateOfficialModelRequestSchema,
        response: responses,
      },
    },
    async (request) =>
      options.service.updateModel(
        request.params.id,
        bodyRecord(request.body) as unknown as AdminUpdateOfficialModelRequest,
        context(request),
      ),
  );

  app.post(
    "/admin/v1/official-models/:id/delete",
    {
      bodyLimit: 1024,
      schema: {
        operationId: adminOperation("deleteAdminOfficialModel"),
        tags: ["official-generation"],
        params: Type.Object(
          { id: Type.String({ format: "uuid" }) },
          { additionalProperties: false },
        ),
        body: AdminDeleteOfficialModelRequestSchema,
        response: responses,
      },
    },
    async (request) =>
      options.service.deleteModel(
        request.params.id,
        request.body,
        context(request),
      ),
  );
  for (const [action, operationId] of [
    ["archive", "archiveAdminOfficialModel"],
    ["restore", "restoreAdminOfficialModel"],
  ] as const) {
    app.post(
      `/admin/v1/official-models/:id/${action}`,
      {
        bodyLimit: 1024,
        schema: {
          operationId: adminOperation(operationId),
          tags: ["official-generation"],
          params: Type.Object(
            { id: Type.String({ format: "uuid" }) },
            { additionalProperties: false },
          ),
          body: Type.Object(
            {
              expectedUpdatedAt: Type.String({
                format: "date-time",
                maxLength: 40,
              }),
            },
            { additionalProperties: false },
          ),
          response: responses,
        },
      },
      async (request) =>
        options.service.setModelArchived(
          request.params.id,
          action === "archive",
          context(request),
          request.body.expectedUpdatedAt,
        ),
    );
  }

  app.post(
    "/admin/v1/credit-settings",
    {
      schema: {
        operationId: adminOperation("updateAdminCreditSettings"),
        tags: ["official-generation"],
        body: AdminRequestBodySchema,
        response: responses,
      },
    },
    async (request) =>
      options.service.updateCreditSettings(
        bodyRecord(request.body) as unknown as AdminUpdateCreditSettingsRequest,
        context(request),
      ),
  );
  app.post(
    "/admin/v1/redemption-code-batches",
    {
      bodyLimit: 16 * 1024,
      schema: {
        operationId: adminOperation("createAdminRedemptionBatch"),
        tags: ["official-generation"],
        body: AdminRequestBodySchema,
        response: responses,
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          await options.service.createRedemptionBatch(
            bodyRecord(
              request.body,
            ) as unknown as AdminCreateRedemptionBatchRequest,
            context(request),
          ),
        ),
  );
  app.post(
    "/admin/v1/redemption-code-batches/:id/revoke",
    {
      schema: {
        operationId: adminOperation("revokeAdminRedemptionBatch"),
        tags: ["official-generation"],
        params: PathIdSchema,
        response: responses,
      },
    },
    async (request) =>
      options.service.revokeRedemptionBatch(
        request.params.id,
        context(request),
      ),
  );

  app.get(
    "/admin/v1/users/:id/credits",
    {
      schema: {
        operationId: adminOperation("getAdminUserCredits"),
        tags: ["official-generation"],
        params: PathIdSchema,
        response: responses,
      },
    },
    async (request) =>
      options.service.getUserCredits(request.params.id, context(request)),
  );
  app.post(
    "/admin/v1/users/:id/credits/adjust",
    {
      bodyLimit: 16 * 1024,
      schema: {
        operationId: adminOperation("adjustAdminUserCredits"),
        tags: ["official-generation"],
        params: PathIdSchema,
        body: AdminRequestBodySchema,
        response: responses,
      },
    },
    async (request) =>
      options.service.adjustUserCredits(
        request.params.id,
        bodyRecord(request.body) as unknown as AdminCreditAdjustmentRequest,
        context(request),
      ),
  );
}
