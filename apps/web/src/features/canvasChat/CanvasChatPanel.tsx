import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useReactFlow } from "@xyflow/react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  History,
  ImageIcon,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  WandSparkles,
  X,
  Zap,
} from "lucide-react";
import type { OfficialChatModel } from "@ai-canvas-cloud/contracts";
import { TooltipIconButton } from "@/components/TooltipIconButton";
import { useAuthStore } from "@/features/auth/useAuthStore";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useProjectStore } from "@/store/useProjectStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useSettingsDialogStore } from "@/store/useSettingsDialogStore";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import { useHistoryStore } from "@/store/useHistoryStore";
import { useCreditBalanceRuntime } from "@/features/officialGeneration/creditRuntime";
import { useOfficialGenerationRuntime } from "@/features/officialGeneration/runtime";
import { resolveRuntimeModelConfig } from "@/features/settings/providerConfig";
import { markdownToHtml } from "@/features/llm/outputViewer";
import { createRichPromptDocumentFromText } from "@/features/richPrompt/promptCompiler";
import { useDialogFocus } from "@/hooks/useDialogFocus";
import { platformBridge } from "@/platform";
import { themeClasses } from "@/styles/themeClasses";
import { useCanvasChatStore } from "./store";
import { loadOfficialChatModels } from "./transport";
import { promptTarget, selectedChatReferences } from "./canvasActions";
import type { ChatAnswer, ChatModelOption, ChatReference } from "./types";
import "./canvasChat.css";

function IconButton({
  label,
  onClick,
  children,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="chat-icon-button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
export function CanvasChatButton() {
  const open = useCanvasChatStore((state) => state.open);
  const toggle = useCanvasChatStore((state) => state.toggle);
  return (
    <TooltipIconButton
      label="AI 创作助手"
      testId="canvas-chat-button"
      expanded={open}
      controls="canvas-chat-panel"
      onClick={toggle}
      className={`${themeClasses.iconButton} h-8 w-8 rounded-md ${open ? "bg-[var(--accent-violet-soft)] text-[var(--accent-violet-strong)]" : ""}`}
      icon={<MessageSquare aria-hidden="true" className="h-4 w-4" />}
    />
  );
}
function ReferenceChip({
  reference,
  onRemove,
  onToggleContext,
}: {
  reference: ChatReference;
  onRemove?: () => void;
  onToggleContext?: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (!reference.assetId) return;
    let active = true;
    void platformBridge
      .resolveWorkspaceAssetUrl(`cloud-assets/${reference.assetId}`)
      .then((value) => {
        if (active) {
          setUrl(value);
          setUnavailable(false);
        }
      })
      .catch(() => {
        if (active) setUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [reference.assetId]);
  return (
    <span
      className={`chat-reference ${unavailable ? "is-unavailable" : ""}`}
      title={
        reference.text ??
        (unavailable ? "图片不可用，请移除或替换" : reference.label)
      }
    >
      {url ? (
        <img
          src={url}
          alt={reference.label}
          onError={() => {
            setUrl(null);
            setUnavailable(true);
          }}
        />
      ) : reference.kind === "image" ? (
        <ImageIcon size={14} />
      ) : (
        <FileText size={14} />
      )}
      <span>
        {unavailable ? "图片不可用" : reference.label}
        {reference.excludedFromContext ? " · 已排除" : ""}
      </span>
      {onToggleContext ? (
        <IconButton
          label={
            reference.excludedFromContext
              ? "恢复用于后续对话"
              : "从后续对话上下文排除引用"
          }
          onClick={onToggleContext}
        >
          <X size={12} />
        </IconButton>
      ) : null}
      {onRemove ? (
        <IconButton label={`移除引用：${reference.label}`} onClick={onRemove}>
          <X size={12} />
        </IconButton>
      ) : null}
    </span>
  );
}
function Reply({
  answer,
  onAdd,
  onApply,
  canApply,
  regenerate,
  regeneratingDisabled,
  versions,
  onVersion,
  version,
}: {
  answer: ChatAnswer;
  onAdd: (text: string) => void;
  onApply: (text: string) => void;
  canApply: boolean;
  regenerate: () => void;
  regeneratingDisabled: boolean;
  versions: number;
  onVersion: (version: number) => void;
  version: number;
}) {
  const [selectedText, setSelectedText] = useState("");
  const [copied, setCopied] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const html = useMemo(
    () =>
      markdownToHtml(answer.text).replaceAll(
        "<a href=",
        '<a target="_blank" rel="noopener noreferrer" href=',
      ),
    [answer.text],
  );
  const text = selectedText || answer.text;
  return (
    <article className="chat-reply">
      <div className="chat-message-meta">
        <span className="chat-assistant-mark">
          <Sparkles size={12} />
        </span>
        <span>{answer.modelName}</span>
        {answer.source === "official" ? (
          <span className="chat-source-tag">平台模型</span>
        ) : null}
      </div>
      <div
        ref={root}
        className="chat-markdown"
        onMouseUp={() => {
          const selection = window.getSelection();
          setSelectedText(
            selection?.anchorNode &&
              root.current?.contains(selection.anchorNode)
              ? selection.toString().trim()
              : "",
          );
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {!answer.text && answer.status === "running" ? (
        <div className="chat-thinking" role="status">
          <span />
          <span />
          <span />
          <span className="sr-only">正在思考</span>
        </div>
      ) : null}
      {answer.error ? (
        <p className="chat-message-error">{answer.error}</p>
      ) : null}
      {answer.status === "stopped" ? (
        <p className="chat-message-note">
          已停止
          {answer.billingStatus === "captured"
            ? " · 已按本次回答扣除积分"
            : answer.billingStatus === "released"
              ? " · 积分已退回"
              : ""}
        </p>
      ) : null}
      {answer.status === "error" && answer.source === "official" ? (
        <p className="chat-message-note">
          {answer.billingStatus === "released"
            ? "本次积分已退回"
            : answer.billingStatus === "captured"
              ? "本次回答已结算"
              : "积分状态待确认，可重新打开侧栏查看"}
        </p>
      ) : null}
      {answer.status !== "running" ? (
        <div className="chat-reply-actions">
          <IconButton
            label={copied ? "已复制" : "复制回答"}
            disabled={!text}
            onClick={() => {
              void navigator.clipboard
                .writeText(text)
                .then(() => setCopied(true))
                .catch(() =>
                  useFeedbackStore.getState().notify({
                    tone: "warning",
                    title: "复制失败，请手动选中复制",
                  }),
                );
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </IconButton>
          <button type="button" disabled={!text} onClick={() => onAdd(text)}>
            <Plus size={13} />
            {selectedText ? "选中文字建节点" : "添加为节点"}
          </button>
          <button
            type="button"
            disabled={!text || !canApply}
            title={
              canApply
                ? "预览后填入选中节点"
                : "请选择一个未连接上游文本的图片或视频生成节点"
            }
            onClick={() => onApply(text)}
          >
            <WandSparkles size={13} />
            填入提示词
          </button>
          <IconButton
            label="重新生成回答"
            disabled={regeneratingDisabled}
            onClick={regenerate}
          >
            <RotateCcw size={13} />
          </IconButton>
          {versions > 1 ? (
            <span className="chat-versions">
              <IconButton
                label="上一个回答版本"
                disabled={version === 0 || regeneratingDisabled}
                onClick={() => onVersion(version - 1)}
              >
                <ChevronLeft size={12} />
              </IconButton>
              {version + 1}/{versions}
              <IconButton
                label="下一个回答版本"
                disabled={version === versions - 1 || regeneratingDisabled}
                onClick={() => onVersion(version + 1)}
              >
                <ChevronRight size={12} />
              </IconButton>
            </span>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
function ApplyPromptDialog({
  target,
  text,
  onClose,
}: {
  target: {
    id: string;
    name: string;
    prompt: string;
    fingerprint: string;
    projectId: string;
  };
  text: string;
  onClose: () => void;
}) {
  const notify = useFeedbackStore((state) => state.notify);
  const ref = useDialogFocus<HTMLDivElement>(true, onClose);
  const apply = () => {
    const canvas = useCanvasStore.getState();
    const node = canvas.nodes.find((item) => item.id === target.id);
    if (
      useProjectStore.getState().activeProjectId !== target.projectId ||
      !node ||
      JSON.stringify([node.data.prompt, node.data.richPrompt]) !==
        target.fingerprint ||
      !promptTarget(
        canvas.nodes.map((item) => ({
          ...item,
          selected: item.id === target.id,
        })),
        canvas.edges,
      )
    ) {
      notify({ tone: "warning", title: "目标节点已变化，请重新预览" });
      onClose();
      return;
    }
    useHistoryStore.getState().runTracked(() =>
      canvas.updateNodeData(target.id, {
        prompt: text,
        ...(node.type === "generateNode"
          ? { richPrompt: createRichPromptDocumentFromText(text) }
          : {}),
      }),
    );
    notify({ tone: "success", title: "提示词已填入，可撤销" });
    onClose();
  };
  return (
    <div
      className="chat-apply-backdrop"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="chat-apply-title"
        tabIndex={-1}
        className="chat-apply-dialog"
      >
        <header>
          <h2 id="chat-apply-title">填入提示词</h2>
          <IconButton label="关闭预览" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </header>
        <p>目标：{target.name}</p>
        <label>
          原提示词<pre>{target.prompt || "（空）"}</pre>
        </label>
        <label>
          新提示词<pre>{text}</pre>
        </label>
        <footer>
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button type="button" className="chat-primary" onClick={apply}>
            确认替换
          </button>
        </footer>
      </div>
    </div>
  );
}

export function CanvasChatPanel() {
  const chat = useCanvasChatStore();
  const session = useAuthStore((state) => state.session);
  const projectId = useProjectStore((state) => state.activeProjectId);
  const nodes = useCanvasStore((state) => state.nodes);
  const edges = useCanvasStore((state) => state.edges);
  const config = useSettingsStore((state) => state.config);
  const officialRuntime = useOfficialGenerationRuntime();
  const balance = useCreditBalanceRuntime();
  const [officialModels, setOfficialModels] = useState<OfficialChatModel[]>([]);
  const [officialError, setOfficialError] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [mobile, setMobile] = useState(
    () => window.matchMedia("(max-width: 640px)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia("(max-width: 640px)");
    const update = () => setMobile(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [apply, setApply] = useState<{
    target: Parameters<typeof ApplyPromptDialog>[0]["target"];
    text: string;
  } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const resize = useRef({ x: 0, width: 400 });
  const reactFlow = useReactFlow();
  const conversation = chat.document?.conversations.find(
    (item) => item.id === chat.document?.activeId,
  );
  const notify = useFeedbackStore((state) => state.notify);
  const openSettings = useSettingsDialogStore((state) => state.open);
  const close = () => {
    useCanvasChatStore.setState({ open: false });
    document
      .querySelector<HTMLButtonElement>('[data-testid="canvas-chat-button"]')
      ?.focus();
  };
  useEffect(() => {
    if (!session || !projectId) {
      if (useCanvasChatStore.getState().scope)
        useCanvasChatStore.getState().reset();
      return;
    }
    if (!chat.open && !useCanvasChatStore.getState().scope) return;
    void useCanvasChatStore.getState().load({
      userId: session.user.id,
      workspaceId: session.workspace.id,
      projectId,
    });
  }, [chat.open, session?.user.id, session?.workspace.id, projectId, session]);
  useEffect(() => {
    if (!chat.open || !session) return;
    let active = true;
    void loadOfficialChatModels()
      .then((result) => {
        if (active) {
          setOfficialModels(
            result.preferences.effectiveEnabled ? result.models : [],
          );
          setOfficialError(false);
        }
      })
      .catch(() => {
        if (active) {
          setOfficialModels([]);
          setOfficialError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [chat.open, session, officialRuntime.preferences?.effectiveEnabled]);
  useEffect(() => {
    if (chat.open) inputRef.current?.focus();
  }, [chat.open, conversation?.id]);
  useEffect(() => {
    if (chat.open && atBottom)
      bottomRef.current?.scrollIntoView({ block: "end" });
  }, [chat.open, conversation?.exchanges, atBottom]);
  const models = useMemo<ChatModelOption[]>(
    () => [
      ...officialModels.map((model) => ({
        value: `official:${model.id}`,
        name: model.name,
        source: "official" as const,
        supportsVision: model.supportsVision,
        contextCharacters: model.contextCharacters,
        maxOutputTokens: model.maxOutputTokens,
        price: model.price,
      })),
      ...config.modelEntries
        .filter(
          (model) =>
            model.category === "chat" &&
            resolveRuntimeModelConfig(config, {
              modelEntryId: model.id,
              category: "chat",
              requireCredentials: true,
            }).ok,
        )
        .map((model) => ({
          value: `custom:${model.id}`,
          name: `${model.displayName} · ${config.providerProfiles.find((provider) => provider.id === model.providerProfileId)?.name ?? "自定义"}`,
          source: "custom" as const,
          supportsVision: model.supportsVision === true,
          contextCharacters: model.contextCharacters ?? 32000,
          maxOutputTokens: model.maxOutputTokens ?? 4096,
        })),
    ],
    [officialModels, config],
  );
  const selectedModel = models.find(
    (model) => model.value === conversation?.model,
  );
  const target = promptTarget(nodes, edges);
  const selectedCount = nodes.filter((node) => node.selected).length;
  const insufficient =
    selectedModel?.source === "official" &&
    balance !== null &&
    balance.available < (selectedModel.price ?? 0);
  const addReferences = () => {
    const result = selectedChatReferences(nodes);
    chat.addReferences(result.references);
    if (result.unsupported)
      notify({
        tone: "warning",
        title: `已添加 ${result.references.length} 个引用`,
        message: "空文本、未入云图片及其他节点暂不支持引用。",
      });
    if (!selectedCount) notify({ title: "请先在画布中选择文本或图片节点" });
  };
  const addNode = (text: string) => {
    if (!projectId || chat.scope?.projectId !== projectId) return;
    const rect = document
      .getElementById("canvas-chat-panel")
      ?.getBoundingClientRect();
    const position = reactFlow.screenToFlowPosition({
      x: Math.max(120, (rect?.left ?? window.innerWidth) / 2),
      y: window.innerHeight / 2,
    });
    useHistoryStore.getState().runTracked(() => {
      const canvas = useCanvasStore.getState();
      const id = canvas.addTextNode(position);
      if (id)
        canvas.updateNodeData(id, {
          text,
          richPrompt: createRichPromptDocumentFromText(text),
          generationMode: "text",
        });
    });
    notify({ tone: "success", title: "已添加文本节点，可撤销" });
  };
  const previewApply = (text: string) => {
    if (!target || !projectId) return;
    setApply({
      target: {
        id: target.id,
        name: target.type === "generateNode" ? "图片生成节点" : "视频生成节点",
        prompt: String(target.data.prompt ?? ""),
        fingerprint: JSON.stringify([
          target.data.prompt,
          target.data.richPrompt,
        ]),
        projectId,
      },
      text,
    });
  };
  const send = () => {
    if (selectedModel && !insufficient) {
      setAtBottom(true);
      void chat.send(selectedModel);
    }
  };
  if (!chat.open) return null;
  const ready = Boolean(
    conversation && !chat.loading && chat.scope?.projectId === projectId,
  );
  return (
    <>
      <aside
        id="canvas-chat-panel"
        role={mobile ? "dialog" : undefined}
        aria-modal={mobile ? true : undefined}
        aria-label="AI 创作助手"
        className="canvas-chat-panel"
        style={{ width: chat.width }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (mobile && event.key === "Tab") {
            const elements = Array.from(
              event.currentTarget.querySelectorAll<HTMLElement>(
                'button:not([disabled]),select:not([disabled]),textarea:not([disabled]),input:not([disabled]),[tabindex="0"]',
              ),
            ).filter((element) => element.getClientRects().length > 0);
            const first = elements[0],
              last = elements.at(-1);
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
          if (event.key === "Escape") {
            event.preventDefault();
            close();
          }
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      >
        <div
          className="chat-resizer"
          role="separator"
          tabIndex={0}
          aria-label="调整 AI 侧栏宽度"
          aria-orientation="vertical"
          aria-valuemin={360}
          aria-valuemax={640}
          aria-valuenow={chat.width}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            resize.current = { x: event.clientX, width: chat.width };
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              chat.setWidth(
                resize.current.width + resize.current.x - event.clientX,
              );
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              chat.setWidth(
                chat.width + (event.key === "ArrowLeft" ? 20 : -20),
              );
            }
          }}
        />
        <header className="chat-header">
          <span className="chat-brand-mark">
            <Sparkles size={17} />
          </span>
          <div>
            <h2>AI 创作助手</h2>
            <p>想法，在这里展开</p>
          </div>
          <div className="chat-header-actions">
            <IconButton
              label="会话历史"
              onClick={() => setHistoryOpen(!historyOpen)}
            >
              <History size={17} />
            </IconButton>
            <IconButton
              label="新建对话"
              disabled={!ready}
              onClick={() => {
                chat.newConversation();
                setHistoryOpen(false);
              }}
            >
              <Plus size={18} />
            </IconButton>
            <IconButton label="关闭 AI 侧栏" onClick={close}>
              <X size={17} />
            </IconButton>
          </div>
        </header>
        <div className="chat-session-bar">
          <button type="button" onClick={() => setHistoryOpen(!historyOpen)}>
            <MessageSquare size={13} />
            <span>{conversation?.title ?? "新对话"}</span>
            <ChevronDown size={13} />
          </button>
          <span>仅此设备</span>
        </div>
        {historyOpen ? (
          <div className="chat-history">
            <div className="chat-history-heading">此项目的对话</div>
            {chat.document?.conversations.map((item) => (
              <div
                key={item.id}
                className={`chat-history-row ${item.id === conversation?.id ? "is-active" : ""}`}
              >
                {renameId === item.id ? (
                  <input
                    aria-label="会话名称"
                    autoFocus
                    defaultValue={item.title}
                    maxLength={80}
                    onBlur={(event) => {
                      const title = event.target.value.trim();
                      if (title) {
                        const current = useCanvasChatStore.getState().document;
                        if (current) {
                          const next = structuredClone(current);
                          next.conversations.find(
                            (candidate) => candidate.id === item.id,
                          )!.title = title;
                          useCanvasChatStore.setState({ document: next });
                          chat.edit(() => undefined);
                        }
                      }
                      setRenameId(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.currentTarget.blur();
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      chat.select(item.id);
                      setHistoryOpen(false);
                    }}
                  >
                    {item.title}
                  </button>
                )}
                <IconButton
                  label={`重命名：${item.title}`}
                  onClick={() => setRenameId(item.id)}
                >
                  <Pencil size={13} />
                </IconButton>
                <IconButton
                  label={`删除对话：${item.title}`}
                  onClick={() => {
                    void useFeedbackStore
                      .getState()
                      .confirm({
                        title: "删除本机对话",
                        message:
                          "仅删除此设备上的会话记录，已添加到画布的节点不受影响。",
                        confirmLabel: "删除",
                        tone: "danger",
                      })
                      .then((confirmed) => {
                        if (confirmed) chat.remove(item.id);
                      });
                  }}
                >
                  <Trash2 size={13} />
                </IconButton>
              </div>
            ))}
          </div>
        ) : null}
        <div
          className="chat-messages"
          ref={messagesRef}
          onScroll={(event) => {
            const element = event.currentTarget;
            setAtBottom(
              element.scrollHeight - element.scrollTop - element.clientHeight <
                64,
            );
          }}
        >
          {chat.loading ? (
            <div className="chat-loading">
              <Loader2 size={18} className="animate-spin" />
              读取本机对话…
            </div>
          ) : null}
          {!projectId ? (
            <div className="chat-empty">
              <Sparkles size={26} />
              <h3>先打开一个项目</h3>
              <p>每个项目都有自己的创作对话。</p>
            </div>
          ) : ready && !conversation?.exchanges.length ? (
            <div className="chat-empty">
              <span className="chat-empty-mark">
                <Sparkles size={27} />
              </span>
              <h3>从一个想法开始</h3>
              <p>
                聊创意、看参考图、打磨提示词。
                <br />
                选中画布素材，就能一起讨论。
              </p>
              <div className="chat-starters">
                {[
                  {
                    icon: WandSparkles,
                    label: "优化提示词",
                    prompt: "帮我优化一段图片生成提示词：",
                  },
                  {
                    icon: ImageIcon,
                    label: "分析参考图",
                    prompt:
                      "请分析引用图片的构图、光影、材质和风格，并整理成可用于生图的提示词。",
                  },
                  {
                    icon: Sparkles,
                    label: "拓展创意",
                    prompt: "围绕这个主题，给我 3 个有区别的视觉创意方向：",
                  },
                  {
                    icon: FileText,
                    label: "整理分镜",
                    prompt:
                      "帮我把下面的想法整理成分镜，每个镜头包括画面描述、景别和运镜：",
                  },
                ].map((starter) => (
                  <button
                    key={starter.label}
                    type="button"
                    onClick={() => {
                      chat.edit((draft) => {
                        draft.draft = starter.prompt;
                      });
                      if (starter.label === "分析参考图" && selectedCount)
                        addReferences();
                      inputRef.current?.focus();
                    }}
                  >
                    <starter.icon size={15} />
                    {starter.label}
                    <ChevronRight size={12} />
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {conversation?.exchanges.map((exchange, index) => {
            const answer = exchange.answers[exchange.activeAnswer];
            return (
              <div key={exchange.id} className="chat-exchange">
                <div className="chat-user-message">
                  <div className="chat-user-text">{exchange.text}</div>
                  {exchange.references.length ? (
                    <div className="chat-reference-list">
                      {exchange.references.map((reference) => (
                        <ReferenceChip
                          key={reference.id}
                          reference={reference}
                          onToggleContext={() =>
                            chat.edit((draft) => {
                              const item = draft.exchanges[
                                index
                              ].references.find(
                                (item) => item.id === reference.id,
                              );
                              if (item)
                                item.excludedFromContext =
                                  !item.excludedFromContext;
                            })
                          }
                        />
                      ))}
                    </div>
                  ) : null}
                </div>
                {answer ? (
                  <Reply
                    key={answer.id}
                    answer={answer}
                    onAdd={addNode}
                    onApply={previewApply}
                    canApply={Boolean(target)}
                    regenerate={() => {
                      if (selectedModel && !insufficient) {
                        setAtBottom(true);
                        void chat.send(selectedModel, index);
                      }
                    }}
                    regeneratingDisabled={
                      Boolean(chat.running) || !selectedModel || insufficient
                    }
                    versions={exchange.answers.length}
                    version={exchange.activeAnswer}
                    onVersion={(version) =>
                      chat.edit((draft) => {
                        draft.exchanges[index].activeAnswer = version;
                      })
                    }
                  />
                ) : null}
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>
        {!atBottom ? (
          <button
            type="button"
            className="chat-back-to-bottom"
            onClick={() => {
              setAtBottom(true);
              bottomRef.current?.scrollIntoView({ block: "end" });
            }}
          >
            <ArrowDown size={13} />
            回到最新
          </button>
        ) : null}
        <div className="chat-composer-area">
          {chat.error ? (
            <div className="chat-error" role="alert">
              {chat.error}
              {!chat.document && chat.scope ? (
                <button
                  type="button"
                  onClick={() => void chat.load(chat.scope!)}
                >
                  重试
                </button>
              ) : null}
            </div>
          ) : null}
          {chat.omitted > 0 ? (
            <p className="chat-context-note">
              较早的 {chat.omitted} 轮对话未加入本次上下文，历史仍保留。
            </p>
          ) : null}
          {conversation?.references.length ? (
            <div className="chat-reference-list chat-draft-references">
              {conversation.references.map((reference) => (
                <ReferenceChip
                  key={reference.id}
                  reference={reference}
                  onRemove={() =>
                    chat.edit((draft) => {
                      draft.references = draft.references.filter(
                        (item) => item.id !== reference.id,
                      );
                    })
                  }
                />
              ))}
            </div>
          ) : null}
          <div className="chat-composer">
            <button
              type="button"
              className="chat-add-reference"
              disabled={!ready || Boolean(chat.running)}
              onClick={addReferences}
            >
              <Plus size={13} />
              {selectedCount
                ? `引用选中节点 · ${selectedCount}`
                : "添加画布引用"}
            </button>
            <textarea
              ref={inputRef}
              aria-label="向 AI 创作助手提问"
              placeholder="描述你的想法，或添加画布素材一起聊…"
              value={conversation?.draft ?? ""}
              disabled={!ready}
              rows={3}
              maxLength={128000}
              onChange={(event) =>
                chat.edit((draft) => {
                  draft.draft = event.target.value;
                })
              }
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing &&
                  event.nativeEvent.keyCode !== 229
                ) {
                  event.preventDefault();
                  send();
                }
              }}
            />
            <div className="chat-composer-toolbar">
              <div className="chat-model-select">
                <select
                  aria-label="选择 AI 对话模型"
                  value={conversation?.model ?? ""}
                  disabled={!ready || Boolean(chat.running)}
                  onChange={(event) =>
                    chat.edit((draft) => {
                      draft.model = event.target.value;
                    })
                  }
                >
                  <option value="">
                    {conversation?.model
                      ? "原模型不可用，请重新选择"
                      : "选择模型"}
                  </option>
                  <optgroup label="平台模型">
                    {models
                      .filter((model) => model.source === "official")
                      .map((model) => (
                        <option key={model.value} value={model.value}>
                          {model.name}
                          {model.supportsVision ? " · 识图" : ""} ·{" "}
                          {model.price} 积分/次
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label="自定义模型">
                    {models
                      .filter((model) => model.source === "custom")
                      .map((model) => (
                        <option key={model.value} value={model.value}>
                          {model.name}
                          {model.supportsVision ? " · 识图" : ""}
                        </option>
                      ))}
                  </optgroup>
                </select>
                <ChevronDown size={12} />
              </div>
              <IconButton
                label="对话模型设置"
                onClick={() => openSettings("models")}
              >
                <Settings2 size={15} />
              </IconButton>
              {chat.running ? (
                <button
                  type="button"
                  aria-label="停止回答"
                  className="chat-send is-stopping"
                  onClick={chat.stop}
                >
                  <Square size={14} />
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="发送消息"
                  className="chat-send"
                  disabled={
                    !ready ||
                    !selectedModel ||
                    insufficient ||
                    (!conversation?.draft.trim() &&
                      !conversation?.references.length)
                  }
                  onClick={send}
                >
                  <ArrowUp size={18} />
                </button>
              )}
            </div>
          </div>
          <div className="chat-composer-caption">
            {selectedModel?.source === "official" ? (
              <span>
                <Zap size={11} />
                {selectedModel.price} 积分/次
                {insufficient ? " · 积分不足" : " · 已有内容时停止仍扣除"}
              </span>
            ) : (
              <span>Enter 发送 · Shift + Enter 换行</span>
            )}
            {officialError ? (
              <button type="button" onClick={() => openSettings("credits")}>
                平台模型暂不可用
              </button>
            ) : !models.length ? (
              <button type="button" onClick={() => openSettings("models")}>
                配置文本模型
              </button>
            ) : null}
          </div>
        </div>
      </aside>
      {apply ? (
        <ApplyPromptDialog
          target={apply.target}
          text={apply.text}
          onClose={() => setApply(null)}
        />
      ) : null}
    </>
  );
}
