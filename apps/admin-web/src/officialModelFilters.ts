import type { AdminOfficialModel } from "@ai-canvas-cloud/contracts";

export type ModelFilters = {
  keyword?: string;
  providerRevisionId?: string;
  status?: "all" | "active" | "disabled";
};

export function matchesModel(
  model: Pick<
    AdminOfficialModel,
    "name" | "upstreamModelId" | "providerRevisionId" | "status"
  >,
  { keyword, providerRevisionId, status }: ModelFilters,
) {
  if ((status === "active" || status === "disabled") && model.status !== status)
    return false;
  if (providerRevisionId && model.providerRevisionId !== providerRevisionId)
    return false;
  const query = keyword?.trim().toLowerCase();
  return (
    !query ||
    model.name.toLowerCase().includes(query) ||
    model.upstreamModelId.toLowerCase().includes(query)
  );
}
