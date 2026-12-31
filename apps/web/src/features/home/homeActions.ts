import type {
  AuthSessionResponse,
  DeleteProjectResponse,
  ProjectResponse,
  ProjectsResponse,
} from "@ai-canvas-cloud/contracts";
import { CloudApiError, requestCloudJson } from "@/api/cloudApiClient";
import { examples, type HomeExample } from "./homeExamples";

export const tools = {
  image: { label: "生成图片", name: "图片创作", node: "generateNode" },
  video: { label: "生成视频", name: "视频创作", node: "videoGenerateNode" },
  panorama: { label: "全景图片", name: "全景图片", node: "panoramaNode" },
  split: {
    label: "文本分割",
    name: "文本分割",
    node: "inlineTextSplitterNode",
  },
} as const;
export type Tool = keyof typeof tools;
export type Launch =
  | { kind: "blank" }
  | { kind: Tool }
  | { kind: "example"; id: HomeExample["id"] };
export type HomeAction = Launch | { kind: "projects" | "recent" | "community" };

export function describeLaunch(action: Launch) {
  if (action.kind === "blank")
    return { name: "未命名项目", node: null, prompt: "" };
  if (action.kind === "example") {
    const example = examples.find((item) => item.id === action.id);
    if (!example) throw new Error("示例已更新，请重新选择。");
    return {
      name: example.title,
      node: example.id === "summit" ? tools.video.node : tools.image.node,
      prompt: example.prompt,
    };
  }
  return {
    name: tools[action.kind].name,
    node: tools[action.kind].node,
    prompt: "",
  };
}

export function fetchHomeProjects(
  limit: number,
  cursor: string | null,
  signal: AbortSignal,
) {
  const query = new URLSearchParams({
    status: "active",
    limit: String(limit),
    includePreview: "1",
  });
  if (cursor) query.set("cursor", cursor);
  return requestCloudJson<ProjectsResponse>("/projects?" + query, { signal });
}

export function canvasHref(id: string | null) {
  return id ? "/canvas?projectId=" + encodeURIComponent(id) : "/canvas";
}

export function launchKey(session: AuthSessionResponse, id: string) {
  return ["ai-canvas-launch", session.user.id, session.workspace.id, id].join(
    ":",
  );
}

export async function deleteHomeProjects(
  session: AuthSessionResponse,
  ids: string[],
  signal: AbortSignal,
  progress: (completed: number) => void,
) {
  const deleted = new Set<string>();
  let reason = "";
  // Each DELETE takes the same workspace quota lock. Keep the confirmed batch
  // sequential and stop scheduling requests if the page or session changes.
  for (const [index, id] of ids.entries()) {
    if (signal.aborted) break;
    try {
      const result = await requestCloudJson<DeleteProjectResponse>(
        `/projects/${encodeURIComponent(id)}`,
        { method: "DELETE", signal },
      );
      if (result?.ok !== true) throw new Error("Missing deletion confirmation");
      deleted.add(id);
      try {
        sessionStorage.removeItem(launchKey(session, id));
      } catch {
        // Storage can be unavailable even when the cloud request succeeded.
      }
      void import("@/features/settings/localVault")
        .then(({ deleteRememberedLocalTaskQueue }) =>
          deleteRememberedLocalTaskQueue(session.user.id, id),
        )
        .catch(() => undefined);
    } catch (error) {
      if (error instanceof CloudApiError) {
        if ([401, 403, 429].includes(error.status)) {
          reason =
            error.status === 429
              ? "操作频繁，请稍后重试。"
              : "请检查登录状态和删除权限。";
          break;
        }
        if (error.code === "RESOURCE_NOT_FOUND")
          reason = "项目已不存在或无法访问，请刷新列表。";
      }
      reason ||= "请刷新确认或稍后重试。";
    }
    progress(index + 1);
  }
  return { deleted, reason };
}

// Only a small allowlisted action is carried between documents. Never store prompts or model settings.
export function readLaunch(key: string): Launch | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const action = JSON.parse(raw);
    if (
      action?.kind === "example" &&
      examples.some((item) => item.id === action.id)
    )
      return { kind: "example", id: action.id };
    if (typeof action?.kind === "string" && Object.hasOwn(tools, action.kind))
      return { kind: action.kind };
  } catch {
    /* Storage may be unavailable for ordinary project links. */
  }
  return null;
}

export async function createHomeProject(
  id: string,
  action: Launch,
  session: AuthSessionResponse,
  signal: AbortSignal,
) {
  const { name, node } = describeLaunch(action);
  const key = launchKey(session, id);
  if (node) sessionStorage.setItem(key, JSON.stringify(action));
  try {
    const { project } = await requestCloudJson<ProjectResponse>("/projects", {
      method: "POST",
      body: JSON.stringify({ id, name }),
      signal,
    });
    if (project.id !== id || project.archivedAt)
      throw new Error("项目不可用，请重新创建。");
    return canvasHref(id);
  } catch (error) {
    if (node) sessionStorage.removeItem(key);
    throw error;
  }
}
