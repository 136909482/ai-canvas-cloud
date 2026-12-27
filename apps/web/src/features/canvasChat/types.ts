export interface ChatScope {
  userId: string;
  workspaceId: string;
  projectId: string;
}
export interface ChatReference {
  id: string;
  nodeId: string;
  label: string;
  kind: "text" | "image";
  text?: string;
  assetId?: string;
  excludedFromContext?: boolean;
}
export interface ChatAnswer {
  id: string;
  text: string;
  modelId: string;
  modelName: string;
  source: "official" | "custom";
  status: "running" | "complete" | "stopped" | "error";
  error?: string;
  officialRequestId?: string;
  billingStatus?: "reserved" | "captured" | "released";
}
export interface ChatExchange {
  id: string;
  text: string;
  references: ChatReference[];
  answers: ChatAnswer[];
  activeAnswer: number;
}
export interface ChatConversation {
  id: string;
  title: string;
  updatedAt: number;
  model: string;
  draft: string;
  references: ChatReference[];
  exchanges: ChatExchange[];
}
export interface ChatHistoryDocument {
  schemaVersion: 1;
  scope: ChatScope;
  activeId: string;
  conversations: ChatConversation[];
}
export interface ChatModelOption {
  value: string;
  name: string;
  source: "official" | "custom";
  supportsVision: boolean;
  contextCharacters: number;
  maxOutputTokens: number;
  price?: number;
}
