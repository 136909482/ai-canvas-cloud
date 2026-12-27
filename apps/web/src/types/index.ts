import type { Edge, Node, NodeProps } from "@xyflow/react";
import type {
  AssetKind,
  CanvasEdgeStyle,
  CanvasPerformanceMode as CloudCanvasPerformanceMode,
  CanvasPreferences,
  CanvasThemeMode,
} from "@ai-canvas-cloud/contracts";
import type { ProviderId } from "@/config/modelCatalog";
import type { RichPromptDocument } from "@/features/richPrompt/types";
import type { InteriorDesignConfigV1 } from "@/features/interiorDesign/types";

export type ModelTestStatus = "idle" | "testing" | "success" | "error";
export type ThemeMode = CanvasThemeMode;
export type CanvasPerformanceMode = CloudCanvasPerformanceMode;
export type EdgeStyle = CanvasEdgeStyle;
export type ModelCategory = "chat" | "image" | "video";
export type CustomModelKind = ModelCategory;
export type ModelSource = "discovered" | "manual";
export type ModelEntryStatus = "available" | "missing" | "unbound";
export type ProviderProtocol =
  "openai-compatible" | "dashscope" | "custom-http-image-v1";
export type ProviderAuthMode = "none" | "bearer" | "x-api-key" | "api-key";
export type ImageRequestMode = "sync" | "async";
export type ImageOperationType =
  "text-to-image" | "image-to-image" | "image-edit";
export type ImageInputFidelity = "low" | "high";
export type GptImageQuality = "auto" | "low" | "medium" | "high";
export type GptImageBackground = "auto" | "opaque" | "transparent";
export type ImageEditBrushMode = "paint" | "erase";
export type CompareMode = "slider" | "toggle";
export type CompareImageSlot = "image1" | "image2";
export type GroupNodeLayoutMode = "manual";
export type GroupNodeColor =
  "violet" | "blue" | "green" | "amber" | "rose" | "slate";
export type LLMOutputFormat = "text" | "json" | "markdown";
export type LLMNodeStatus = "idle" | "running" | "success" | "error";
export type LLMOutputNodeStatus = "queued" | "generating" | "done" | "error";
export type ImageCropNodeStatus = "idle" | "running" | "done" | "error";
export type VideoGenerateMode = "text" | "keyframes" | "reference";
export type ImageResponseFormat = "url" | "b64_json";

export interface ProviderProfileConfig {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  authMode: ProviderAuthMode;
  customManifestId?: string;
  baseUrl: string;
  enabled: boolean;
  imageRequestMode: ImageRequestMode;
  imageResponseFormat?: ImageResponseFormat;
  createdAt: number;
  updatedAt: number;
  lastDiscoveryAt?: number;
}

export type CustomImageTemplateValue =
  | string
  | number
  | boolean
  | null
  | CustomImageTemplateValue[]
  | { [key: string]: CustomImageTemplateValue };

export interface CustomImageResultMapping {
  imageUrlPaths: string[];
  base64Paths: string[];
}

export interface CustomImageFileMapping {
  field: string;
  source: "referenceImages" | "editImage" | "mask";
  multiple?: boolean;
}

export interface CustomImageRequestMapping {
  path: string;
  method: "POST";
  contentType: "json" | "multipart";
  query?: Record<string, CustomImageTemplateValue>;
  body?: Record<string, CustomImageTemplateValue>;
  files?: CustomImageFileMapping[];
  taskIdPath?: string;
  result?: CustomImageResultMapping;
}

export interface CustomImagePollMapping {
  path: string;
  method: "GET" | "POST";
  query?: Record<string, CustomImageTemplateValue>;
  body?: Record<string, CustomImageTemplateValue>;
  intervalSeconds: number;
  timeoutSeconds: number;
  statusPath: string;
  successValues: string[];
  failureValues: string[];
  errorPath?: string;
  result: CustomImageResultMapping;
}

export interface CustomImageProviderManifestV1 {
  id: string;
  schemaVersion: 1;
  name: string;
  executionMode: "sync" | "polling";
  capabilities: {
    generate: true;
    edit: boolean;
  };
  submit: {
    generate: CustomImageRequestMapping;
    edit?: CustomImageRequestMapping;
  };
  poll?: CustomImagePollMapping;
  createdAt: number;
  updatedAt: number;
}

export interface CustomImageProviderImportV1 {
  schemaVersion: 1;
  manifest: Omit<
    CustomImageProviderManifestV1,
    "id" | "createdAt" | "updatedAt"
  >;
  defaults?: {
    providerName?: string;
    baseUrl?: string;
    authMode?: ProviderAuthMode;
    suggestedModels?: Array<{ modelId: string; displayName?: string }>;
  };
}

export type ImageApiProtocol =
  import("@ai-canvas-cloud/contracts").ImageApiProtocol;

export interface ModelEntry {
  id: string;
  providerProfileId: string | null;
  modelId: string;
  displayName: string;
  category: ModelCategory;
  source: ModelSource;
  status: ModelEntryStatus;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  lastSeenAt?: number;
  imageApiProtocol?: ImageApiProtocol;
  supportsVision?: boolean;
  contextCharacters?: number;
  maxOutputTokens?: number;
}

export interface RuntimeModelConfig extends ModelEntry {
  apiKey: string;
  baseUrl: string;
  apiUrl: string;
  provider: ProviderId;
  protocol: ProviderProtocol;
  authMode: ProviderAuthMode;
  customManifest?: CustomImageProviderManifestV1;
  imageRequestMode: ImageRequestMode;
  imageResponseFormat?: ImageResponseFormat;
  requestMode: ImageRequestMode;
}

export interface ApiConfig {
  defaultModelEntryId: string;
  lastUsedModelEntryIds?: Partial<Record<ModelCategory, string>>;
  modelEntries: ModelEntry[];
  providerProfiles: ProviderProfileConfig[];
  customImageProviderManifests: CustomImageProviderManifestV1[];
  providerApiKeys: Record<string, string>;
  localModelBindings: Record<string, string>;
  storage: StorageConfig;
}

export interface WorkspaceConfigFile {
  version: 1;
  storage: CanvasPreferences;
}

export interface StorageConfig extends CanvasPreferences {
  workspaceDirectoryName: string;
  workspaceConfigured: boolean;
}

export interface WorkspaceImageAsset {
  assetId?: string;
  projectId?: string | null;
  assetKind?: AssetKind;
  relativePath: string;
  mimeType: string;
  fileName: string;
  thumbnailRelativePath?: string;
  previewRelativePath?: string;
  displayWidth?: number;
  displayHeight?: number;
  originalWidth?: number;
  originalHeight?: number;
}

export type GenerateStatus =
  "idle" | "queued" | "generating" | "done" | "error";

export interface ImageNodeData extends Record<string, unknown> {
  prompt: string;
  negativePrompt: string;
  imageUrl: string | null;
  imageAsset?: WorkspaceImageAsset | null;
  name?: string;
  imageNaturalWidth?: number;
  imageNaturalHeight?: number;
  status: GenerateStatus;
  errorMsg: string;
  ratio: string;
  model: string;
  referenceImageUrl: string | null;
}

export interface VideoNodeData extends Record<string, unknown> {
  videoUrl: string | null;
  videoAsset?: WorkspaceImageAsset | null;
  name?: string;
  duration: number;
  videoWidth: number;
  videoHeight: number;
  status: GenerateStatus;
  errorMsg: string;
}

export interface VideoGenerateNodeData extends Record<string, unknown> {
  prompt: string;
  model: string;
  mode: VideoGenerateMode;
  ratio: "16:9" | "9:16";
  duration: "5s" | "10s";
  resolution: "480p" | "720p" | "1080p";
  connectedTextNode: string | null;
  referenceSourceOrder: string[];
  firstFrameSourceNodeId: string | null;
  lastFrameSourceNodeId: string | null;
  status: GenerateStatus;
  errorMsg: string;
}

export interface GenerateNodeData extends Record<string, unknown> {
  customImageName?: string;
  generatedImageTitle?: string;
  prompt: string;
  richPrompt?: RichPromptDocument | null;
  /** Editable addition while prompt/richPrompt derive from a connected text source. */
  promptSupplement?: {
    prompt: string;
    richPrompt?: RichPromptDocument | null;
  } | null;
  negativePrompt: string;
  imageUrl: string | null;
  imageAsset?: WorkspaceImageAsset | null;
  status: GenerateStatus;
  errorMsg: string;
  ratio: string;
  model: string;
  resolution: string;
  quality: GptImageQuality;
  outputCount?: number;
  background?: GptImageBackground;
  googleSearch: boolean;
  googleImageSearch: boolean;
  connectedTextNode: string | null;
  referenceSourceOrder: string[];
  maskInputEnabled: boolean;
  maskSourceNodeId: string | null;
  activeTaskId: string | null;
}

export interface InteriorDesignNodeData extends Record<string, unknown> {
  config: InteriorDesignConfigV1;
  compiledPrompt: string;
  outputTextNodeId: string | null;
}

export type InteriorRefurnishRecognitionStatus =
  "idle" | "recognizing" | "done" | "error";

export interface InteriorRefurnishBinding {
  sourceNodeId: string;
  partName: string;
}

export interface InteriorRefurnishNodeData extends Record<string, unknown> {
  schemaVersion: 1;
  sceneSourceNodeId: string | null;
  productSourceOrder: string[];
  bindings: InteriorRefurnishBinding[];
  recognizedParts: string[];
  manualParts: string[];
  requirements: string;
  recognitionModel: string;
  recognitionStatus: InteriorRefurnishRecognitionStatus;
  recognitionError: string;
  model: string;
  resolution: string;
  prompt: string;
  imageUrl: string | null;
  imageAsset?: WorkspaceImageAsset | null;
  status: GenerateStatus;
  errorMsg: string;
  activeTaskId: string | null;
  autoResizeHeight: number | null;
}

export interface ImageEditNodeData extends Record<string, unknown> {
  sourceImageNodeId: string | null;
  prompt: string;
  negativePrompt: string;
  model: string;
  ratio: string;
  resolution: string;
  status: GenerateStatus;
  errorMsg: string;
  referenceSourceOrder: string[];
  activeTaskId: string | null;
  maskDataUrl: string | null;
  maskUpdatedAt: number | null;
  brushSize: number;
  brushMode: ImageEditBrushMode;
  maskVisible: boolean;
}

export type EntourageFeature = "rich" | "plants" | "people";

export interface EntouragePlacement {
  id: string;
  /** 配景类型标识，如 tree / shrub / flower / person */
  kind: string;
  /** 中文标签，如 乔木 / 人物 */
  label: string;
  /** 归一化边界框 [x1, y1, x2, y2]，0~1，相对原图 */
  box: [number, number, number, number];
  /** 该配景的局部重绘提示词 */
  prompt: string;
}

export interface EntourageNodeData extends Record<string, unknown> {
  /** 输入图片源节点 id */
  sourceImageNodeId: string | null;
  /** 当前选择的功能入口 */
  feature: EntourageFeature;
  /** 最近一次 AI 规划出的放置计划（供展示/复用） */
  placements: EntouragePlacement[];
  /** 添加配景后的结果图 */
  imageUrl: string | null;
  imageAsset?: WorkspaceImageAsset | null;
  status: GenerateStatus;
  errorMsg: string;
  /** 局部重绘使用的图片模型 */
  model: string;
  /** 重绘输出画幅；Auto 表示跟随输入图 */
  ratio: string;
  /** 重绘输出分辨率 */
  resolution: string;
  /** AI 规划使用的 Chat（视觉语言）模型 */
  plannerModel: string;
  activeTaskId: string | null;
  lastRunAt: number | null;
  prompt: string;
}

export interface GeneratedPreviewNodeData extends Record<string, unknown> {
  customImageName?: string;
  label: string;
  imageUrl: string;
  imageAsset?: WorkspaceImageAsset | null;
  prompt: string;
  model: string;
  modelName?: string | null;
  apiProfileName?: string | null;
  ratio: string;
  status: GenerateStatus;
  errorMsg: string;
  imageWidth: number;
  imageHeight: number;
  sourceGenerateNodeId: string;
  sourceImageNodeId?: string | null;
  originOperation?: "generate" | "image-edit" | "crop";
  taskId: string | null;
  createdAt: number;
  layoutMode?: "auto" | "manual";
  resultDisplay?: "inline" | "canvas";
}

export interface TextNodeData extends Record<string, unknown> {
  text: string;
  richPrompt?: RichPromptDocument | null;
  label?: string;
  generationMode?: "ai" | "text";
  generationPrompt?: string;
  model?: string;
}

export interface TextSplitterNodeData extends Record<string, unknown> {
  inputText: string;
  connectedTextNode: string | null;
  separator: string;
  outputNodeIds: string[];
  lastRunAt: number | null;
  errorMsg: string;
}

export interface InlineTextSplitterNodeData extends Record<string, unknown> {
  inputText: string;
  connectedTextNode: string | null;
  separator: string;
  parts: string[];
  lastRunAt: number | null;
  errorMsg: string;
}

export interface CompareNodeData extends Record<string, unknown> {
  mode: CompareMode;
  activeSlot: CompareImageSlot;
  sliderPosition: number;
}

export interface ImageCropNodeData extends Record<string, unknown> {
  sourceImageNodeId: string | null;
  rowCount: number;
  columnCount: number;
  horizontalCuts: number[];
  verticalCuts: number[];
  outputPreviewNodeIds: string[];
  lastRunAt: number | null;
  status: ImageCropNodeStatus;
  errorMsg: string;
}

export interface GroupNodeData extends Record<string, unknown> {
  label: string;
  layoutMode: GroupNodeLayoutMode;
  color?: GroupNodeColor;
}

export interface LLMNodeData extends Record<string, unknown> {
  presetId: string | null;
  instructionPrompt: string;
  richPrompt?: RichPromptDocument | null;
  inputText: string;
  inputRichPrompt?: RichPromptDocument | null;
  connectedTextNode: string | null;
  inputImageSourceOrder: string[];
  model: string;
  outputFormat: LLMOutputFormat;
  outputNodeId: string | null;
  outputText: string;
  outputJson: string;
  status: LLMNodeStatus;
  errorMsg: string;
}

export interface LLMInputFileData extends Record<string, unknown> {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  content: string;
  uploadedAt: number;
}

export interface LLMFileNodeData extends LLMNodeData {
  inputFiles: LLMInputFileData[];
}

export interface LLMOutputTextNodeData extends Record<string, unknown> {
  text: string;
  label: string;
  status: LLMOutputNodeStatus;
  errorMsg: string;
  sourceLLMNodeId: string;
  outputFormat: LLMOutputFormat;
  createdAt: number;
  layoutMode?: "auto" | "manual";
}

export interface TestImageNodeData extends Record<string, unknown> {
  imageUrl: string | null;
  imageAsset?: WorkspaceImageAsset | null;
  name: string;
  imageNaturalWidth?: number;
  imageNaturalHeight?: number;
  description: string;
  tags: string[];
  source: string;
  resolution: string;
  status: GenerateStatus;
  errorMsg: string;
}

export interface PanoramaNodeData extends Record<string, unknown> {
  sourceImageNodeId: string | null;
  imageUrl: string | null;
  imageAsset?: WorkspaceImageAsset | null;
  name?: string;
  width?: number;
  height?: number;
  autoRotate: boolean;
}

export type GenerateTaskStatus = "queued" | "running" | "done" | "error";
export type GenerateTaskRemoteStatus = "IN_PROGRESS" | "SUCCESS" | "FAILURE";
export type GenerateTaskPhase = "requesting" | "polling" | "persisting";
export type GenerateTaskExecutionMode = "sync" | "polling";
export type GenerateTaskAdapterId =
  | "gemini-generate-content"
  | "openai-chat-image-sync"
  | "openai-compatible-sync"
  | "openai-compatible-task-polling"
  | "dashscope-image-sync"
  | "custom-http-image-v1"
  | "dashscope-video-polling";

export interface GenerateTaskImageSource {
  sourceNodeId: string | null;
  imageUrl: string;
  assetRelativePath: string | null;
}

export interface GenerateTask {
  id: string;
  displayId: string;
  projectId: string | null;
  kind: "image" | "video";
  sourceNodeId: string;
  previewNodeId: string | null;
  model: string;
  prompt: string;
  negativePrompt: string;
  ratio: string;
  resolution: string;
  operationType: ImageOperationType;
  sourceImageNodeId: string | null;
  maskImageUrl?: string | null;
  apiProfileId?: string | null;
  apiProfileName?: string | null;
  provider?: string | null;
  referenceImages: GenerateTaskImageSource[];
  editImageSource?: GenerateTaskImageSource | null;
  maskImageSource?: GenerateTaskImageSource | null;
  inputFidelity?: ImageInputFidelity | null;
  quality?: GptImageQuality | null;
  background?: GptImageBackground | null;
  googleSearch?: boolean;
  googleImageSearch?: boolean;
  videoMode?: VideoGenerateMode | null;
  videoDuration?: VideoGenerateNodeData["duration"] | null;
  resultImageAsset?: WorkspaceImageAsset | null;
  resultVideoAsset?: WorkspaceImageAsset | null;
  status: GenerateTaskStatus;
  phase?: GenerateTaskPhase | null;
  executionMode?: GenerateTaskExecutionMode | null;
  adapterId?: GenerateTaskAdapterId | null;
  providerBindingFingerprint?: string | null;
  providerManifestId?: string | null;
  providerManifestVersion?: 1 | null;
  errorMsg: string;
  remoteTaskId: string | null;
  remoteStatus: GenerateTaskRemoteStatus | null;
  // Set only when the official API confirms an unsuccessful terminal state.
  officialTerminalStatus?: "failed" | "canceled" | null;
  telemetryAttemptId?: string | null;
  telemetryStartedAt?: number | null;
  createdAt: number;
  startedAt: number;
  finishedAt: number | null;
}

export interface CanvasSnapshot {
  nodes: Node[];
  edges: Edge[];
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  schemaVersion: 1;
  nodes: Node[];
  edges: Edge[];
  createdAt: number;
  updatedAt: number;
}

export interface WorkflowTemplateLibrary {
  type: "ai-canvas-workflow-templates";
  version: 1;
  templates: WorkflowTemplate[];
}

export interface TaskQueueSnapshot {
  tasks: GenerateTask[];
}

export interface ProjectSnapshot {
  schemaVersion: number;
  canvas: CanvasSnapshot;
  taskQueue: TaskQueueSnapshot;
}

export interface ProjectRecord {
  id: string;
  name: string;
  savedSnapshot: ProjectSnapshot;
  workingSnapshot: ProjectSnapshot;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
  archivedAt?: number | null;
}

export interface WorkspaceData {
  projects: ProjectRecord[];
  activeProjectId: string | null;
  lastOpenedProjectId: string | null;
}

export type AppNodeType =
  | "imageNode"
  | "videoNode"
  | "videoGenerateNode"
  | "imageCropNode"
  | "textNode"
  | "textSplitterNode"
  | "inlineTextSplitterNode"
  | "generateNode"
  | "interiorDesignNode"
  | "interiorRefurnishNode"
  | "imageEditNode"
  | "entourageNode"
  | "experimentalGenerateNode"
  | "generatedPreviewNode"
  | "compareNode"
  | "groupNode"
  | "llmNode"
  | "llmFileNode"
  | "llmOutputTextNode"
  | "testImageNode"
  | "panoramaNode";

export const IMAGE_SOURCE_NODE_TYPES = [
  "imageNode",
  "generateNode",
  "generatedPreviewNode",
  "testImageNode",
  "entourageNode",
  "interiorRefurnishNode",
] as const;
export const WORKSPACE_ASSET_NODE_TYPES = [
  "imageNode",
  "videoNode",
  "generateNode",
  "interiorRefurnishNode",
  "generatedPreviewNode",
  "testImageNode",
  "panoramaNode",
] as const;

export function isImageSourceNodeType(
  type: string | undefined | null,
): type is (typeof IMAGE_SOURCE_NODE_TYPES)[number] {
  return (
    typeof type === "string" &&
    IMAGE_SOURCE_NODE_TYPES.includes(
      type as (typeof IMAGE_SOURCE_NODE_TYPES)[number],
    )
  );
}

export function isWorkspaceAssetNodeType(
  type: string | undefined | null,
): type is (typeof WORKSPACE_ASSET_NODE_TYPES)[number] {
  return (
    typeof type === "string" &&
    WORKSPACE_ASSET_NODE_TYPES.includes(
      type as (typeof WORKSPACE_ASSET_NODE_TYPES)[number],
    )
  );
}

export interface AppNodeDataMap {
  imageNode: ImageNodeData;
  videoNode: VideoNodeData;
  videoGenerateNode: VideoGenerateNodeData;
  imageCropNode: ImageCropNodeData;
  textNode: TextNodeData;
  textSplitterNode: TextSplitterNodeData;
  inlineTextSplitterNode: InlineTextSplitterNodeData;
  generateNode: GenerateNodeData;
  interiorDesignNode: InteriorDesignNodeData;
  interiorRefurnishNode: InteriorRefurnishNodeData;
  imageEditNode: ImageEditNodeData;
  entourageNode: EntourageNodeData;
  experimentalGenerateNode: GenerateNodeData;
  generatedPreviewNode: GeneratedPreviewNodeData;
  compareNode: CompareNodeData;
  groupNode: GroupNodeData;
  llmNode: LLMNodeData;
  llmFileNode: LLMFileNodeData;
  llmOutputTextNode: LLMOutputTextNodeData;
  testImageNode: TestImageNodeData;
  panoramaNode: PanoramaNodeData;
}

export type AppNode<T extends AppNodeType = AppNodeType> = Node<
  AppNodeDataMap[T],
  T
>;

export type AppNodeProps<T extends AppNodeType> = NodeProps<AppNode<T>>;
