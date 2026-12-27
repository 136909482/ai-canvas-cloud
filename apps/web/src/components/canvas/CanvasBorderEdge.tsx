import { useEffect, type CSSProperties } from "react";
import {
  BezierEdge,
  SimpleBezierEdge,
  SmoothStepEdge,
  StepEdge,
  StraightEdge,
  Position,
  ConnectionLineType,
  getBezierPath,
  getSimpleBezierPath,
  getSmoothStepPath,
  getStraightPath,
  useStoreApi,
  type ConnectionLineComponentProps,
  type EdgeProps,
} from "@xyflow/react";
import { getCanvasHandleBorderPoint } from "./canvasHandleGeometry";
import { resolveCanvasBodyConnection } from "./canvasBodyConnection";

const edgeRenderers = {
  default: BezierEdge,
  simplebezier: SimpleBezierEdge,
  smoothstep: SmoothStepEdge,
  step: StepEdge,
  straight: StraightEdge,
};

// Overlapping, tapered strokes feather the tail along the actual curve, even
// on folded edges. No full-edge blur surface or per-frame React work is needed.
const generationFlowLayers = [
  { span: 12, width: 16, alpha: 0.035, ink: "aura" },
  { span: 9, width: 10, alpha: 0.08, ink: "aura" },
  { span: 6, width: 6, alpha: 0.2, ink: "aura" },
  { span: 32, width: 0.7, alpha: 0.18, ink: "tail" },
  { span: 28, width: 1, alpha: 0.16, ink: "tail" },
  { span: 24, width: 1.2, alpha: 0.18, ink: "tail" },
  { span: 20, width: 1.5, alpha: 0.2, ink: "tail" },
  { span: 16, width: 1.8, alpha: 0.24, ink: "tail" },
  { span: 12, width: 2, alpha: 0.3, ink: "body" },
  { span: 8, width: 2.2, alpha: 0.38, ink: "body" },
  { span: 5, width: 2.4, alpha: 0.5, ink: "body" },
  { span: 2.8, width: 2.6, alpha: 0.65, ink: "head" },
  { span: 1.2, width: 2.8, alpha: 1, ink: "head" },
] as const;

export function CanvasBorderEdge(props: EdgeProps) {
  // EdgeWrapper already rerenders when either endpoint moves or resizes.
  // Read its node bounds without adding subscriptions per edge.
  const { nodeLookup } = useStoreApi().getState();
  const source = getCanvasHandleBorderPoint(
    { x: props.sourceX, y: props.sourceY },
    props.sourcePosition,
    nodeLookup.get(props.source),
  );
  const target = getCanvasHandleBorderPoint(
    { x: props.targetX, y: props.targetY },
    props.targetPosition,
    nodeLookup.get(props.target),
  );
  const Renderer =
    edgeRenderers[props.type as keyof typeof edgeRenderers] ?? BezierEdge;
  const pathParams = {
    sourceX: source.x,
    sourceY: source.y,
    targetX: target.x,
    targetY: target.y,
    sourcePosition: props.sourcePosition,
    targetPosition: props.targetPosition,
  };
  const generationFlow = props.data?.canvasGenerationFlow === true;
  // Use the same path options and border anchors as the underlying edge.
  const flowPath = !generationFlow
    ? null
    : props.type === "straight"
      ? getStraightPath(pathParams)[0]
      : props.type === "simplebezier"
        ? getSimpleBezierPath(pathParams)[0]
        : props.type === "step" || props.type === "smoothstep"
          ? getSmoothStepPath({
              ...pathParams,
              ...props.pathOptions,
              ...(props.type === "step" ? { borderRadius: 0 } : {}),
            })[0]
          : getBezierPath({ ...pathParams, ...props.pathOptions })[0];
  return (
    <>
      <Renderer {...props} {...pathParams} />
      {flowPath ? (
        <g
          className="canvas-generation-edge-flow"
          aria-hidden="true"
          data-testid="generation-edge-flow"
        >
          {generationFlowLayers.map((layer, index) => (
            <path
              key={index}
              d={flowPath}
              pathLength={100}
              className={
                index === generationFlowLayers.length - 1
                  ? "canvas-generation-edge-flow__core"
                  : "canvas-generation-edge-flow__trail"
              }
              style={
                {
                  "--flow-span": layer.span,
                  "--flow-end": layer.span - 132,
                  strokeWidth: layer.width,
                  strokeOpacity: layer.alpha,
                  stroke: `var(--generation-flow-${layer.ink})`,
                } as CSSProperties
              }
            />
          ))}
          <circle
            cx={target.x}
            cy={target.y}
            r={5}
            className="canvas-generation-edge-flow__arrival"
          />
        </g>
      ) : null}
    </>
  );
}

export function CanvasBorderConnectionLine({
  fromX,
  fromY,
  fromNode,
  fromHandle,
  fromPosition,
  pointer,
  connectionLineType,
  connectionLineStyle,
}: ConnectionLineComponentProps) {
  const { domNode, nodeLookup, isValidConnection, transform } =
    useStoreApi().getState();
  const bounds = domNode?.getBoundingClientRect();
  const bodyTarget = bounds
    ? resolveCanvasBodyConnection({
        root: domNode,
        point: { x: bounds.left + pointer.x, y: bounds.top + pointer.y },
        fromNode,
        fromHandle,
        getNode: (id) => nodeLookup.get(id),
      })
    : null;
  const validBodyTarget =
    bodyTarget &&
    (!isValidConnection || isValidConnection(bodyTarget.connection))
      ? bodyTarget
      : null;
  const dropNodeElement = validBodyTarget?.nodeElement;
  useEffect(() => {
    if (!dropNodeElement) return;
    dropNodeElement.setAttribute("data-connection-drop-target", "true");
    return () => dropNodeElement.removeAttribute("data-connection-drop-target");
  }, [dropNodeElement]);
  const source = getCanvasHandleBorderPoint(
    { x: fromX, y: fromY },
    fromPosition,
    fromNode,
  );
  // The loose end always follows the pointer, including above compatible nodes.
  // Only the completed edge is anchored to the destination border.
  const target = {
    x: (pointer.x - transform[0]) / transform[2],
    y: (pointer.y - transform[1]) / transform[2],
  };
  const targetPosition = {
    left: Position.Right,
    right: Position.Left,
    top: Position.Bottom,
    bottom: Position.Top,
  }[fromPosition];
  const pathParams = {
    sourceX: source.x,
    sourceY: source.y,
    sourcePosition: fromPosition,
    targetX: target.x,
    targetY: target.y,
    targetPosition,
  };
  let path: string;
  switch (connectionLineType) {
    case ConnectionLineType.Bezier:
      [path] = getBezierPath(pathParams);
      break;
    case ConnectionLineType.SimpleBezier:
      [path] = getSimpleBezierPath(pathParams);
      break;
    case ConnectionLineType.Step:
      [path] = getSmoothStepPath({ ...pathParams, borderRadius: 0 });
      break;
    case ConnectionLineType.SmoothStep:
      [path] = getSmoothStepPath(pathParams);
      break;
    default:
      [path] = getStraightPath(pathParams);
  }
  return (
    <path
      d={path}
      fill="none"
      className="react-flow__connection-path"
      style={connectionLineStyle}
    />
  );
}
