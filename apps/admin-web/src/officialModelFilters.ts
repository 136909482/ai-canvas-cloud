import type {
  AdminOfficialModel,
  AdminImageChannel,
  ImageApiProtocolSetting,
} from "@ai-canvas-cloud/contracts";

export const IMAGE_API_LABELS = {
  auto: "自动识别",
  "gemini-generate-content": "Gemini 原生生图",
  "openai-images": "OpenAI Images",
  "openai-chat-completions": "Chat Completions",
} satisfies Record<ImageApiProtocolSetting, string>;

export function modelChannels(model: AdminOfficialModel): AdminImageChannel[] {
  return [
    {
      providerRevisionId: model.providerRevisionId,
      upstreamModelId: model.upstreamModelId,
      imageApiProtocol: model.imageApiProtocolSetting ?? "auto",
      parameterTemplate: model.parameterTemplateSetting ?? "auto",
      enabled: model.primaryEnabled ?? true,
    },
    ...(model.fallbackChannels ?? []),
  ];
}

export type ModelFilters = {
  keyword?: string;
  providerRevisionId?: string;
  status?: "any" | "all" | "active" | "disabled" | "archived";
};

export function matchesModel(
  model: Pick<
    AdminOfficialModel,
    | "name"
    | "upstreamModelId"
    | "providerRevisionId"
    | "fallbackChannels"
    | "status"
    | "archivedAt"
  >,
  { keyword, providerRevisionId, status }: ModelFilters,
) {
  if (status !== "any" && Boolean(model.archivedAt) !== (status === "archived"))
    return false;
  if ((status === "active" || status === "disabled") && model.status !== status)
    return false;
  const channels = [model, ...(model.fallbackChannels ?? [])];
  if (
    providerRevisionId &&
    !channels.some((c) => c.providerRevisionId === providerRevisionId)
  )
    return false;
  const query = keyword?.trim().toLowerCase();
  return (
    !query ||
    model.name.toLowerCase().includes(query) ||
    channels.some((c) => c.upstreamModelId.toLowerCase().includes(query))
  );
}
