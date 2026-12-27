import { useAuthStore } from "@/features/auth/useAuthStore";
import { setCreditBalanceRuntime } from "@/features/officialGeneration/creditRuntime";
import type { OfficialChatResponse } from "@ai-canvas-cloud/contracts";
import { create } from "zustand";
import {
  chatScopeId,
  loadChatHistory,
  saveChatHistory,
} from "@/platform/local/chatHistory";
import { buildConversationContext } from "./context";
import {
  cancelOfficialChat,
  executeCanvasChat,
  getOfficialChatRequest,
} from "./transport";
import type {
  ChatAnswer,
  ChatConversation,
  ChatHistoryDocument,
  ChatModelOption,
  ChatReference,
  ChatScope,
} from "./types";

function newConversation(): ChatConversation {
  return {
    id: crypto.randomUUID(),
    title: "新对话",
    updatedAt: Date.now(),
    model: "",
    draft: "",
    references: [],
    exchanges: [],
  };
}
function newDocument(scope: ChatScope): ChatHistoryDocument {
  const conversation = newConversation();
  return {
    schemaVersion: 1,
    scope,
    activeId: conversation.id,
    conversations: [conversation],
  };
}
interface ChatState {
  open: boolean;
  width: number;
  scope: ChatScope | null;
  document: ChatHistoryDocument | null;
  loading: boolean;
  error: string | null;
  omitted: number;
  running: {
    conversationId: string;
    exchangeId: string;
    answerId: string;
    requestId: string;
    controller: AbortController;
    source: "official" | "custom";
    latestText: string;
  } | null;
  toggle: () => void;
  setWidth: (width: number) => void;
  load: (scope: ChatScope) => Promise<void>;
  reset: () => void;
  edit: (update: (conversation: ChatConversation) => void) => void;
  newConversation: () => void;
  select: (id: string) => void;
  remove: (id: string) => void;
  addReferences: (references: ChatReference[]) => void;
  send: (model: ChatModelOption, regenerateIndex?: number) => Promise<void>;
  stop: () => void;
}
let loadRevision = 0;
let persistence: Promise<void> = Promise.resolve();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function persistNow() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const document = useCanvasChatStore.getState().document;
  if (!document) return;
  const snapshot = structuredClone(document);
  persistence = persistence
    .catch(() => undefined)
    .then(() => saveChatHistory(snapshot))
    .catch(() => {
      const current = useCanvasChatStore.getState();
      if (
        current.scope &&
        chatScopeId(current.scope) === chatScopeId(snapshot.scope)
      )
        useCanvasChatStore.setState({
          error: "聊天记录保存失败，请检查浏览器存储空间。",
        });
    });
}
function scheduleSave() {
  if (!saveTimer) saveTimer = setTimeout(persistNow, 300);
}
function updateDocument(
  update: (document: ChatHistoryDocument) => void,
  immediate = false,
) {
  const current = useCanvasChatStore.getState().document;
  if (!current) return;
  const next = structuredClone(current);
  update(next);
  useCanvasChatStore.setState({ document: next });
  if (immediate) persistNow();
  else scheduleSave();
}
function syncBalance(scope: ChatScope, result: OfficialChatResponse) {
  const session = useAuthStore.getState().session;
  if (
    session?.user.id === scope.userId &&
    session.workspace.id === scope.workspaceId
  )
    setCreditBalanceRuntime(result.balance);
}
function patchAnswer(
  scope: string,
  conversationId: string,
  exchangeId: string,
  answerId: string,
  patch: Partial<ChatAnswer>,
) {
  const current = useCanvasChatStore.getState();
  if (!current.scope || chatScopeId(current.scope) !== scope) return;
  updateDocument((document) => {
    const answer = document.conversations
      .find((item) => item.id === conversationId)
      ?.exchanges.find((item) => item.id === exchangeId)
      ?.answers.find((item) => item.id === answerId);
    if (answer) Object.assign(answer, patch);
  });
}
// Keep interrupted billing metadata current without turning a transport failure into a paid stop.
const settlementTimers = new Map<string, ReturnType<typeof setTimeout>>();
async function refreshSettlement(
  scope: ChatScope,
  requestId: string,
  attempt = 0,
): Promise<void> {
  const key = chatScopeId(scope);
  const current = useCanvasChatStore.getState();
  if (!current.scope || chatScopeId(current.scope) !== key) return;
  const answer = current.document?.conversations
    .flatMap((c) => c.exchanges.flatMap((e) => e.answers))
    .find((a) => a.officialRequestId === requestId);
  if (!answer || answer.billingStatus !== "reserved") return;
  clearTimeout(settlementTimers.get(requestId));
  settlementTimers.delete(requestId);
  let pending = true;
  try {
    let result = await getOfficialChatRequest(requestId);
    if (result.request.status === "ready")
      result = await cancelOfficialChat(requestId);
    if (
      !useCanvasChatStore.getState().scope ||
      chatScopeId(useCanvasChatStore.getState().scope!) !== key
    )
      return;
    syncBalance(scope, result);
    updateDocument((document) => {
      for (const conversation of document.conversations)
        for (const exchange of conversation.exchanges) {
          const found = exchange.answers.find(
            (a) => a.officialRequestId === requestId,
          );
          if (found) found.billingStatus = result.request.billingStatus;
        }
    });
    pending = result.request.billingStatus === "reserved";
  } catch {
    /* Offline billing remains explicitly pending until it can be reconciled. */
  }
  if (
    pending &&
    attempt < 80 &&
    useCanvasChatStore.getState().scope &&
    chatScopeId(useCanvasChatStore.getState().scope!) === key
  )
    settlementTimers.set(
      requestId,
      setTimeout(() => {
        void refreshSettlement(scope, requestId, attempt + 1);
      }, 5000),
    );
}
export const useCanvasChatStore = create<ChatState>((set, get) => ({
  open: false,
  width: 400,
  scope: null,
  document: null,
  loading: false,
  error: null,
  omitted: 0,
  running: null,
  toggle: () => set((state) => ({ open: !state.open })),
  setWidth: (width) => set({ width: Math.max(360, Math.min(640, width)) }),
  async load(scope) {
    if (
      get().scope &&
      chatScopeId(get().scope!) === chatScopeId(scope) &&
      get().document
    )
      return;
    get().stop();
    persistNow();
    const revision = ++loadRevision;
    set({ scope, document: null, loading: true, error: null, omitted: 0 });
    await persistence;
    try {
      const document = (await loadChatHistory(scope)) ?? newDocument(scope);
      const pending: Array<{ answer: ChatAnswer }> = [];
      for (const conversation of document.conversations)
        for (const exchange of conversation.exchanges)
          for (const answer of exchange.answers) {
            if (answer.status === "running") {
              answer.status = "stopped";
              answer.error = "页面已重新加载，上次回答已中断。";
            }
            if (answer.officialRequestId && answer.billingStatus === "reserved")
              pending.push({ answer });
          }
      if (!document.conversations.length) {
        const conversation = newConversation();
        document.conversations.push(conversation);
        document.activeId = conversation.id;
      }
      if (
        !document.conversations.some(
          (conversation) => conversation.id === document.activeId,
        )
      )
        document.activeId = document.conversations[0].id;
      if (revision !== loadRevision) return;
      set({ document, loading: false });
      persistNow();
      for (const { answer } of pending)
        void refreshSettlement(scope, answer.officialRequestId!);
    } catch {
      if (revision === loadRevision)
        set({
          loading: false,
          error: "无法读取本机聊天记录，请重试。",
          document: null,
        });
    }
  },
  reset() {
    get().stop();
    persistNow();
    loadRevision++;
    for (const timer of settlementTimers.values()) clearTimeout(timer);
    settlementTimers.clear();
    set({
      scope: null,
      document: null,
      loading: false,
      error: null,
      open: false,
      running: null,
    });
  },
  edit(update) {
    updateDocument((document) => {
      const conversation = document.conversations.find(
        (item) => item.id === document.activeId,
      );
      if (conversation) {
        update(conversation);
        conversation.updatedAt = Date.now();
      }
    });
  },
  newConversation() {
    get().stop();
    updateDocument((document) => {
      const conversation = newConversation();
      document.conversations.unshift(conversation);
      document.activeId = conversation.id;
    }, true);
    set({ omitted: 0 });
  },
  select(id) {
    get().stop();
    updateDocument((document) => {
      if (document.conversations.some((item) => item.id === id))
        document.activeId = id;
    }, true);
    set({ omitted: 0 });
  },
  remove(id) {
    get().stop();
    updateDocument((document) => {
      document.conversations = document.conversations.filter(
        (item) => item.id !== id,
      );
      if (!document.conversations.length)
        document.conversations.push(newConversation());
      if (document.activeId === id)
        document.activeId = document.conversations[0].id;
    }, true);
  },
  addReferences(references) {
    get().edit((conversation) => {
      for (const reference of references)
        if (
          !conversation.references.some(
            (item) => item.nodeId === reference.nodeId,
          )
        )
          conversation.references.push(reference);
    });
  },
  stop() {
    const running = get().running;
    if (!running) return;
    const owner = get().scope;
    const scope = owner ? chatScopeId(owner) : "";
    patchAnswer(
      scope,
      running.conversationId,
      running.exchangeId,
      running.answerId,
      { status: "stopped", text: running.latestText },
    );
    set({ running: null });
    persistNow();
    if (running.source === "official") {
      void cancelOfficialChat(running.requestId)
        .then((result) => {
          if (owner) syncBalance(owner, result);
          patchAnswer(
            scope,
            running.conversationId,
            running.exchangeId,
            running.answerId,
            { billingStatus: result.request.billingStatus },
          );
        })
        .catch(() => undefined)
        .finally(() => {
          running.controller.abort();
          if (owner) void refreshSettlement(owner, running.requestId);
        });
    } else running.controller.abort();
  },
  async send(model, regenerateIndex) {
    if (get().running || !get().scope || !get().document) return;
    const document = get().document!;
    const conversation = document.conversations.find(
      (item) => item.id === document.activeId,
    );
    if (
      !conversation ||
      (regenerateIndex === undefined &&
        !conversation.draft.trim() &&
        !conversation.references.length)
    )
      return;
    const scope = chatScopeId(get().scope!);
    const next = structuredClone(conversation);
    const index = regenerateIndex ?? next.exchanges.length;
    if (regenerateIndex === undefined)
      next.exchanges.push({
        id: crypto.randomUUID(),
        text: next.draft.trim(),
        references: next.references,
        answers: [],
        activeAnswer: 0,
      });
    if (!next.exchanges[index]) return;
    let context: ReturnType<typeof buildConversationContext>;
    try {
      context = buildConversationContext(next, index, model);
    } catch (error) {
      set({ error: error instanceof Error ? error.message : "上下文不可用" });
      return;
    }
    const requestId = crypto.randomUUID();
    const answerId = crypto.randomUUID();
    const exchangeId = next.exchanges[index].id;
    const controller = new AbortController();
    next.exchanges[index].answers.push({
      id: answerId,
      text: "",
      modelId: model.value,
      modelName: model.name,
      source: model.source,
      status: "running",
      ...(model.source === "official"
        ? { officialRequestId: requestId, billingStatus: "reserved" as const }
        : {}),
    });
    next.exchanges[index].activeAnswer =
      next.exchanges[index].answers.length - 1;
    next.model = model.value;
    if (regenerateIndex === undefined) {
      next.draft = "";
      next.references = [];
    }
    if (next.title === "新对话")
      next.title = (
        next.exchanges[0].text ||
        next.exchanges[0].references[0]?.label ||
        "图片对话"
      ).slice(0, 24);
    next.updatedAt = Date.now();
    updateDocument((draft) => {
      draft.conversations = draft.conversations.map((item) =>
        item.id === next.id ? next : item,
      );
    }, true);
    set({
      running: {
        conversationId: next.id,
        exchangeId,
        answerId,
        requestId,
        controller,
        source: model.source,
        latestText: "",
      },
      error: null,
      omitted: context.omitted,
    });
    let text = "";
    let lastUpdate = 0;
    const active = () =>
      get().running?.answerId === answerId &&
      get().scope &&
      chatScopeId(get().scope!) === scope;
    try {
      const result = await executeCanvasChat({
        model,
        messages: context.messages,
        projectId: document.scope.projectId,
        requestId,
        signal: controller.signal,
        onDelta(delta) {
          text += delta;
          if (!active()) return;
          get().running!.latestText = text;
          if (Date.now() - lastUpdate >= 80) {
            lastUpdate = Date.now();
            patchAnswer(scope, next.id, exchangeId, answerId, { text });
          }
        },
        onSettlement(result) {
          syncBalance(document.scope, result);
          patchAnswer(scope, next.id, exchangeId, answerId, {
            billingStatus: result.request.billingStatus,
          });
        },
      });
      if (active())
        patchAnswer(scope, next.id, exchangeId, answerId, {
          text: result,
          status: "complete",
        });
    } catch (error) {
      if (active())
        patchAnswer(scope, next.id, exchangeId, answerId, {
          text,
          status: controller.signal.aborted ? "stopped" : "error",
          error: controller.signal.aborted
            ? undefined
            : error instanceof Error
              ? error.message
              : "回答失败，请重试",
        });
    } finally {
      if (active()) set({ running: null });
      if (get().scope && chatScopeId(get().scope!) === scope) {
        persistNow();
        if (model.source === "official")
          void refreshSettlement(document.scope, requestId);
      }
    }
  },
}));
