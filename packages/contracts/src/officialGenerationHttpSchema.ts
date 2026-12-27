import { Type } from "@sinclair/typebox";

export const ChatTurnSchema = Type.Object(
  {
    role: Type.Union([Type.Literal("user"), Type.Literal("assistant")]),
    text: Type.String({ maxLength: 128_000 }),
    imageAssetIds: Type.Optional(
      Type.Array(Type.String({ format: "uuid" }), {
        maxItems: 8,
        uniqueItems: true,
      }),
    ),
  },
  { additionalProperties: false },
);
export const ChatStreamBodySchema = Type.Object(
  { messages: Type.Array(ChatTurnSchema, { minItems: 1, maxItems: 64 }) },
  { additionalProperties: false },
);
export const CreateOfficialChatRequestSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    projectId: Type.String({ format: "uuid" }),
    modelId: Type.String({ format: "uuid" }),
    expectedPrice: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
  },
  { additionalProperties: false },
);
export const AdminSaveOfficialChatModelSchema = Type.Object(
  {
    providerRevisionId: Type.String({ format: "uuid" }),
    publicName: Type.String({ minLength: 1, maxLength: 120, pattern: "\\S" }),
    upstreamModelId: Type.String({
      minLength: 1,
      maxLength: 256,
      pattern: "\\S",
    }),
    supportsVision: Type.Boolean(),
    contextCharacters: Type.Integer({ minimum: 1000, maximum: 128_000 }),
    maxOutputTokens: Type.Integer({ minimum: 256, maximum: 16_384 }),
    price: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
    status: Type.Union([Type.Literal("active"), Type.Literal("disabled")]),
  },
  { additionalProperties: false },
);

const Uuid = Type.String({ format: "uuid" });
const NullableString = Type.Union([Type.String(), Type.Null()]);
const Resolution = Type.Union([
  Type.Literal("1K"),
  Type.Literal("2K"),
  Type.Literal("4K"),
]);
const ParameterTemplate = Type.Union([
  Type.Literal("generic"),
  Type.Literal("gpt-image"),
  Type.Literal("nano-banana"),
]);
const Prices = Type.Object(
  {
    "1K": Type.Union([
      Type.Integer({ minimum: 1, maximum: 1_000_000 }),
      Type.Null(),
    ]),
    "2K": Type.Union([
      Type.Integer({ minimum: 1, maximum: 1_000_000 }),
      Type.Null(),
    ]),
    "4K": Type.Union([
      Type.Integer({ minimum: 1, maximum: 1_000_000 }),
      Type.Null(),
    ]),
  },
  { additionalProperties: false },
);
const Capabilities = Type.Object(
  {
    generate: Type.Boolean(),
    edit: Type.Boolean(),
    references: Type.Boolean(),
  },
  { additionalProperties: false },
);

export const OfficialGenerationPreferencesSchema = Type.Object(
  {
    platformEnabled: Type.Boolean(),
    userEnabled: Type.Boolean(),
    effectiveEnabled: Type.Boolean(),
  },
  { additionalProperties: false },
);
export const UpdateOfficialGenerationPreferencesRequestSchema = Type.Object(
  { enabled: Type.Boolean() },
  { additionalProperties: false },
);
const ImageResolutionOptions = Type.Object(
  { qualityAndBackground: Type.Boolean(), mask: Type.Boolean() },
  { additionalProperties: false },
);
export const OfficialModelSummarySchema = Type.Object(
  {
    id: Uuid,
    name: Type.String(),
    parameterTemplate: Type.Optional(ParameterTemplate),
    optionsByResolution: Type.Optional(
      Type.Object(
        {
          "1K": Type.Optional(ImageResolutionOptions),
          "2K": Type.Optional(ImageResolutionOptions),
          "4K": Type.Optional(ImageResolutionOptions),
        },
        { additionalProperties: false },
      ),
    ),
    capabilities: Capabilities,
    prices: Prices,
  },
  { additionalProperties: false },
);
export const OfficialModelsResponseSchema = Type.Object(
  {
    preferences: OfficialGenerationPreferencesSchema,
    models: Type.Array(OfficialModelSummarySchema),
  },
  { additionalProperties: false },
);
const SuccessRate = Type.Union([
  Type.Number({ minimum: 0, maximum: 100 }),
  Type.Null(),
]);
export const OfficialModelHealthResponseSchema = Type.Object(
  {
    asOf: Type.String({ format: "date-time" }),
    models: Type.Array(
      Type.Object(
        {
          id: Uuid,
          name: Type.String(),
          successRate: SuccessRate,
          hours: Type.Array(SuccessRate, { minItems: 24, maxItems: 24 }),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export const CreditBalanceSchema = Type.Object(
  {
    available: Type.Integer({ minimum: 0 }),
    reserved: Type.Integer({ minimum: 0 }),
    updatedAt: Type.String(),
  },
  { additionalProperties: false },
);
export const CreditLedgerEntrySchema = Type.Object(
  {
    id: Uuid,
    type: Type.String(),
    availableDelta: Type.Integer(),
    reservedDelta: Type.Integer(),
    availableBalance: Type.Integer({ minimum: 0 }),
    reservedBalance: Type.Integer({ minimum: 0 }),
    referenceType: NullableString,
    referenceId: NullableString,
    note: NullableString,
    createdAt: Type.String(),
  },
  { additionalProperties: false },
);
export const CreditLedgerPageSchema = Type.Object(
  {
    items: Type.Array(CreditLedgerEntrySchema),
    nextCursor: NullableString,
  },
  { additionalProperties: false },
);
export const RedeemCreditCodeRequestSchema = Type.Object(
  {
    code: Type.String({ minLength: 8, maxLength: 128 }),
    idempotencyKey: Type.String({ minLength: 8, maxLength: 128 }),
  },
  { additionalProperties: false },
);
export const RedeemCreditCodeResponseSchema = Type.Object(
  { credited: Type.Integer({ minimum: 1 }), balance: CreditBalanceSchema },
  { additionalProperties: false },
);
export const CreateOfficialImageTaskRequestSchema = Type.Object(
  {
    projectId: Uuid,
    clientTaskId: Uuid,
    idempotencyKey: Type.String({ minLength: 8, maxLength: 128 }),
    modelId: Uuid,
    resolution: Resolution,
    operationType: Type.Union([Type.Literal("generate"), Type.Literal("edit")]),
    prompt: Type.String({ minLength: 1, maxLength: 20_000 }),
    negativePrompt: Type.Optional(
      Type.Union([Type.String({ maxLength: 10_000 }), Type.Null()]),
    ),
    ratio: Type.String({ minLength: 1, maxLength: 32 }),
    quality: Type.Optional(
      Type.Union([
        Type.Literal("auto"),
        Type.Literal("low"),
        Type.Literal("medium"),
        Type.Literal("high"),
      ]),
    ),
    background: Type.Optional(
      Type.Union([
        Type.Literal("auto"),
        Type.Literal("opaque"),
        Type.Literal("transparent"),
      ]),
    ),
    inputAssetIds: Type.Optional(
      Type.Array(Uuid, { maxItems: 8, uniqueItems: true }),
    ),
    editAssetId: Type.Optional(Type.Union([Uuid, Type.Null()])),
    maskAssetId: Type.Optional(Type.Union([Uuid, Type.Null()])),
  },
  { additionalProperties: false },
);
export const OfficialGenerationTaskSchema = Type.Object(
  {
    id: Uuid,
    clientTaskId: Uuid,
    projectId: Uuid,
    modelId: Uuid,
    modelName: Type.String(),
    resolution: Resolution,
    price: Type.Integer({ minimum: 1 }),
    operationType: Type.Union([Type.Literal("generate"), Type.Literal("edit")]),
    status: Type.Union([
      Type.Literal("queued"),
      Type.Literal("running"),
      Type.Literal("succeeded"),
      Type.Literal("failed"),
      Type.Literal("canceled"),
    ]),
    failureCategory: NullableString,
    resultAssetId: Type.Union([Uuid, Type.Null()]),
    createdAt: Type.String(),
    startedAt: NullableString,
    completedAt: NullableString,
  },
  { additionalProperties: false },
);
export const OfficialGenerationTaskResponseSchema = Type.Object(
  { task: OfficialGenerationTaskSchema, balance: CreditBalanceSchema },
  { additionalProperties: false },
);
export const OfficialGenerationTaskPageSchema = Type.Object(
  {
    items: Type.Array(OfficialGenerationTaskSchema),
    nextCursor: NullableString,
  },
  { additionalProperties: false },
);

export const AdminCreateOfficialProviderRequestSchema = Type.Object(
  {
    displayName: Type.String({ minLength: 1, maxLength: 120 }),
    protocol: Type.Union([
      Type.Literal("openai-compatible"),
      Type.Literal("dashscope"),
    ]),
    baseUrl: Type.String({ minLength: 8, maxLength: 2048 }),
    apiKey: Type.String({ minLength: 1, maxLength: 1024 }),
  },
  { additionalProperties: false },
);
export const AdminUpdateOfficialProviderRequestSchema = Type.Object(
  {
    ...AdminCreateOfficialProviderRequestSchema.properties,
    apiKey: Type.Optional(
      AdminCreateOfficialProviderRequestSchema.properties.apiKey,
    ),
  },
  { additionalProperties: false },
);
const expectedUpdatedAt = Type.String({ format: "date-time", maxLength: 40 });
export const AdminDeleteOfficialModelRequestSchema = Type.Union([
  Type.Object(
    {
      providerRevisionId: Uuid,
      kind: Type.Literal("image"),
      expectedUpdatedAt,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    { providerRevisionId: Uuid, kind: Type.Literal("chat") },
    { additionalProperties: false },
  ),
]);
const ImageChannelFields = {
  imageApiProtocol: Type.Optional(
    Type.Union([
      Type.Literal("auto"),
      Type.Literal("gemini-generate-content"),
      Type.Literal("openai-images"),
      Type.Literal("openai-chat-completions"),
    ]),
  ),
  parameterTemplate: Type.Optional(
    Type.Union([Type.Literal("auto"), ParameterTemplate]),
  ),
  providerRevisionId: Uuid,
  upstreamModelId: Type.String({ minLength: 1, maxLength: 256 }),
};
export const AdminUpsertOfficialModelRequestSchema = Type.Object(
  {
    ...ImageChannelFields,
    primaryEnabled: Type.Optional(Type.Boolean()),
    fallbackChannels: Type.Optional(
      Type.Array(
        Type.Object(
          {
            ...ImageChannelFields,
            enabled: Type.Boolean(),
          },
          { additionalProperties: false },
        ),
        { maxItems: 11 },
      ),
    ),
    publicName: Type.String({ minLength: 1, maxLength: 120 }),
    capabilities: Capabilities,
    prices: Prices,
    status: Type.Union([Type.Literal("active"), Type.Literal("disabled")]),
  },
  { additionalProperties: false },
);
export const AdminUpdateOfficialModelRequestSchema = Type.Union([
  Type.Object(
    { ...AdminUpsertOfficialModelRequestSchema.properties, expectedUpdatedAt },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      status: AdminUpsertOfficialModelRequestSchema.properties.status,
      expectedUpdatedAt,
    },
    { additionalProperties: false },
  ),
]);
export const AdminUpdateCreditSettingsRequestSchema = Type.Object(
  { signupBonus: Type.Integer({ minimum: 0, maximum: 1_000_000 }) },
  { additionalProperties: false },
);
export const AdminCreateRedemptionBatchRequestSchema = Type.Object(
  {
    creditAmount: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
    codeCount: Type.Integer({ minimum: 1, maximum: 10_000 }),
    expiresAt: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    note: Type.Optional(
      Type.Union([Type.String({ minLength: 1, maxLength: 500 }), Type.Null()]),
    ),
  },
  { additionalProperties: false },
);
export const AdminCreditAdjustmentRequestSchema = Type.Object(
  {
    delta: Type.Integer({ minimum: -1_000_000, maximum: 1_000_000 }),
    reason: Type.String({ minLength: 3, maxLength: 500 }),
  },
  { additionalProperties: false },
);

export const OfficialChatModelSchema = Type.Object(
  {
    id: Uuid,
    name: Type.String(),
    supportsVision: Type.Boolean(),
    contextCharacters: Type.Integer(),
    maxOutputTokens: Type.Integer(),
    price: Type.Integer(),
  },
  { additionalProperties: false },
);
export const OfficialChatModelsResponseSchema = Type.Object(
  {
    preferences: OfficialGenerationPreferencesSchema,
    models: Type.Array(OfficialChatModelSchema),
  },
  { additionalProperties: false },
);
export const OfficialChatRequestSummarySchema = Type.Object(
  {
    id: Uuid,
    projectId: Uuid,
    modelName: Type.String(),
    price: Type.Integer(),
    status: Type.Union([
      Type.Literal("ready"),
      Type.Literal("running"),
      Type.Literal("succeeded"),
      Type.Literal("failed"),
      Type.Literal("canceled"),
    ]),
    billingStatus: Type.Union([
      Type.Literal("reserved"),
      Type.Literal("captured"),
      Type.Literal("released"),
    ]),
    hasOutput: Type.Boolean(),
  },
  { additionalProperties: false },
);
export const OfficialChatResponseSchema = Type.Object(
  { request: OfficialChatRequestSummarySchema, balance: CreditBalanceSchema },
  { additionalProperties: false },
);
