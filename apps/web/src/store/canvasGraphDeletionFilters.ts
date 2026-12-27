import type { Edge, Node } from "@xyflow/react";
import { getInlineImageResultIds } from "@/features/canvasGeneration/imageNodePresentation";

type GraphNode = {
  id: string;
  selected?: boolean;
};

type GraphEdge = {
  id: string;
  source: string;
  target: string;
  targetHandle?: string | null;
  selected?: boolean;
};

export function filterNodesDeletedGraph(
  nodes: Node[],
  edges: Edge[],
  removed: ReadonlySet<string>,
  selectedEdgeIds?: ReadonlySet<string>,
) {
  const nodeIdsToDelete = new Set(removed);
  // Compute visibility before removing the source and its edges. A result
  // with a downstream consumer or a separately displayed batch must survive.
  if (
    nodes.some((node) => node.type === "generateNode" && removed.has(node.id))
  ) {
    const inline = getInlineImageResultIds(nodes, edges);
    for (const node of nodes) {
      if (
        inline.has(node.id) &&
        removed.has(String(node.data.sourceGenerateNodeId))
      )
        nodeIdsToDelete.add(node.id);
    }
  }
  const nextNodes = nodes.filter((node) => !nodeIdsToDelete.has(node.id));
  const nextEdges = edges.filter(
    (edge) =>
      !selectedEdgeIds?.has(edge.id) &&
      !nodeIdsToDelete.has(edge.source) &&
      !nodeIdsToDelete.has(edge.target),
  );

  return { nodes: nextNodes, edges: nextEdges };
}

export function filterEdgeDeletedGraph<
  TNode extends GraphNode,
  TEdge extends GraphEdge,
>(nodes: TNode[], edges: TEdge[], edgeId: string) {
  return {
    nodes,
    edges: edges.filter((edge) => edge.id !== edgeId),
  };
}

export function filterEdgesDeletedBySourceTargetGraph<
  TNode extends GraphNode,
  TEdge extends GraphEdge,
>(nodes: TNode[], edges: TEdge[], sourceId: string, targetId: string) {
  return {
    nodes,
    edges: edges.filter(
      (edge) => !(edge.source === sourceId && edge.target === targetId),
    ),
  };
}

export function filterEdgesDeletedBySourceTargetHandleGraph<
  TNode extends GraphNode,
  TEdge extends GraphEdge,
>(
  nodes: TNode[],
  edges: TEdge[],
  sourceId: string,
  targetId: string,
  targetHandle: string,
) {
  return {
    nodes,
    edges: edges.filter(
      (edge) =>
        !(
          edge.source === sourceId &&
          edge.target === targetId &&
          edge.targetHandle === targetHandle
        ),
    ),
  };
}

export function filterEdgesDeletedBySourceTargetExceptHandleGraph<
  TNode extends GraphNode,
  TEdge extends GraphEdge,
>(
  nodes: TNode[],
  edges: TEdge[],
  sourceId: string,
  targetId: string,
  excludedTargetHandle: string,
) {
  return {
    nodes,
    edges: edges.filter(
      (edge) =>
        !(
          edge.source === sourceId &&
          edge.target === targetId &&
          edge.targetHandle !== excludedTargetHandle
        ),
    ),
  };
}

export function filterSelectedElementsDeletedGraph(
  nodes: Node[],
  edges: Edge[],
) {
  const selectedNodeIds = new Set(
    nodes.filter((node) => node.selected).map((node) => node.id),
  );
  const selectedEdgeIds = new Set(
    edges.filter((edge) => edge.selected).map((edge) => edge.id),
  );

  if (selectedNodeIds.size === 0 && selectedEdgeIds.size === 0) {
    return null;
  }

  return filterNodesDeletedGraph(
    nodes,
    edges,
    selectedNodeIds,
    selectedEdgeIds,
  );
}
