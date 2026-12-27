import { Type } from "@sinclair/typebox";
import { AdminSaveOfficialChatModelSchema } from "@ai-canvas-cloud/contracts/official-generation-http-schema";
import {
  AdminErrorResponseSchema,
  AdminJsonObjectSchema,
} from "@ai-canvas-cloud/contracts/admin-http-schema";
import type { AdminOfficialChatService } from "@ai-canvas-cloud/server/modules/admin";
import type { AdminApiConfig } from "../../config.js";
import { adminOperation, adminRequestContext } from "../helpers.js";
import type { AdminFastifyInstance } from "../types.js";
export function registerAdminOfficialChatRoutes(
  app: AdminFastifyInstance,
  options: { config: AdminApiConfig; service: AdminOfficialChatService },
) {
  const response = {
    200: AdminJsonObjectSchema,
    400: AdminErrorResponseSchema,
    401: AdminErrorResponseSchema,
    403: AdminErrorResponseSchema,
    404: AdminErrorResponseSchema,
    503: AdminErrorResponseSchema,
  };
  app.get(
    "/admin/v1/official-chat-models",
    {
      schema: {
        operationId: adminOperation("listAdminOfficialChatModels"),
        tags: ["official-generation"],
        response,
      },
    },
    async (request) =>
      options.service.list(adminRequestContext(request, options.config)),
  );
  app.post(
    "/admin/v1/official-chat-models",
    {
      schema: {
        operationId: adminOperation("createAdminOfficialChatModel"),
        tags: ["official-generation"],
        body: AdminSaveOfficialChatModelSchema,
        response,
      },
    },
    async (request) =>
      options.service.save(
        null,
        request.body,
        adminRequestContext(request, options.config),
      ),
  );
  app.post(
    "/admin/v1/official-chat-models/:id",
    {
      schema: {
        operationId: adminOperation("updateAdminOfficialChatModel"),
        tags: ["official-generation"],
        params: Type.Object(
          { id: Type.String({ format: "uuid" }) },
          { additionalProperties: false },
        ),
        body: AdminSaveOfficialChatModelSchema,
        response,
      },
    },
    async (request) =>
      options.service.save(
        request.params.id,
        request.body,
        adminRequestContext(request, options.config),
      ),
  );
}
