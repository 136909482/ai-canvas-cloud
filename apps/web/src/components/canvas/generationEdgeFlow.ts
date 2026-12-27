import { isSupportedTaskSourceNodeType } from "../../features/generateQueue/taskSourcePolicy.ts";

type GenerationNode = {
  id: string;
  type?: string;
  data: Record<string, unknown>;
};

export function getGeneratingImageNodeIds(nodes: readonly GenerationNode[]) {
  return new Set(
    nodes
      .filter(
        (node) =>
          node.data.status === "generating" &&
          isSupportedTaskSourceNodeType("image", node.type),
      )
      .map((node) => node.id),
  );
}

export function shouldShowGenerationEdgeFlow(
  edge: { source: string; target: string; hidden?: boolean },
  generatingNodeIds: ReadonlySet<string>,
  enabled: boolean,
) {
  return enabled && !edge.hidden && generatingNodeIds.has(edge.target);
}
