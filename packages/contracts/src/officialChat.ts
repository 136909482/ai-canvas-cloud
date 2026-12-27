import type {
  CreditBalance,
  OfficialGenerationPreferences,
} from "./officialGeneration.js";

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
  imageAssetIds?: string[];
}
export interface OfficialChatModel {
  id: string;
  name: string;
  supportsVision: boolean;
  contextCharacters: number;
  maxOutputTokens: number;
  price: number;
}
export interface OfficialChatModelsResponse {
  preferences: OfficialGenerationPreferences;
  models: OfficialChatModel[];
}
export interface AdminOfficialChatModel extends OfficialChatModel {
  providerRevisionId: string;
  providerName: string;
  upstreamModelId: string;
  status: "active" | "disabled";
}
export interface AdminSaveOfficialChatModel {
  providerRevisionId: string;
  publicName: string;
  upstreamModelId: string;
  supportsVision: boolean;
  contextCharacters: number;
  maxOutputTokens: number;
  price: number;
  status: "active" | "disabled";
}
export interface CreateOfficialChatRequest {
  id: string;
  projectId: string;
  modelId: string;
  expectedPrice: number;
}
export interface OfficialChatRequest {
  id: string;
  projectId: string;
  modelName: string;
  price: number;
  status: "ready" | "running" | "succeeded" | "failed" | "canceled";
  billingStatus: "reserved" | "captured" | "released";
  hasOutput: boolean;
}
export interface OfficialChatResponse {
  request: OfficialChatRequest;
  balance: CreditBalance;
}
export type OfficialChatStreamEvent =
  | { type: "delta"; text: string }
  | { type: "done"; result: OfficialChatResponse }
  | { type: "error"; message: string; result?: OfficialChatResponse };
