import { Check, Copy, LoaderCircle } from "lucide-react";
import { SettingsSubdialog } from "@/components/toolbar/SettingsSubdialog";
import { CanvasSettingsSwitch } from "@/components/toolbar/settingsComponents";
import {
  MODEL_TABS,
  getKindLabel,
  type DraftModelCard,
  type DraftProviderProfile,
} from "@/components/toolbar/settingsModel";
import {
  normalizeImageApiProtocol,
  resolveImageApiProtocol,
} from "./imageApiProtocol";

const IMAGE_API_OPTIONS = [
  { value: "auto", label: "自动识别" },
  { value: "gemini-generate-content", label: "Gemini 原生生图" },
  { value: "openai-images", label: "OpenAI 兼容生图（Images）" },
  {
    value: "openai-chat-completions",
    label: "OpenAI 兼容对话生图（Chat Completions）",
  },
];

interface ModelEditorProps {
  provider: DraftProviderProfile;
  model: DraftModelCard;
  creating: boolean;
  status: { state: "idle" | "saving" | "saved" | "error"; message?: string };
  copied: boolean;
  onCopy: () => void;
  onClose: () => void;
  onCreate: () => void;
  update: (patch: Partial<DraftModelCard>) => void;
}
export function ModelEditorDialog({
  provider,
  model,
  creating,
  status,
  copied,
  onCopy,
  onClose,
  onCreate,
  update,
}: ModelEditorProps) {
  const saving = status.state === "saving";
  const automatic = IMAGE_API_OPTIONS.find(
    (option) => option.value === resolveImageApiProtocol(model.modelId),
  )?.label;
  return (
    <SettingsSubdialog
      id="model-settings-dialog-title"
      title={creating ? "手工添加模型" : "模型设置"}
      description={provider.name}
      initialFocus={creating ? "#sc-model-id" : "#model-display-name"}
      closeLabel="关闭模型设置"
      onClose={onClose}
      busy={creating && saving}
      footer={
        <>
          <span
            role={status.state === "error" ? "alert" : "status"}
            className={
              status.state === "error" ? "sc-error mr-auto" : "sc-hint mr-auto"
            }
          >
            {status.message || (!creating && "更改会自动保存")}
          </span>
          {creating ? (
            <>
              <button
                type="button"
                className="sc-button"
                onClick={onClose}
                disabled={saving}
              >
                取消
              </button>
              <button
                type="button"
                className="sc-button sc-primary"
                disabled={!model.modelId.trim() || saving}
                onClick={onCreate}
              >
                {saving && <LoaderCircle size={14} className="animate-spin" />}
                添加模型
              </button>
            </>
          ) : (
            <button type="button" className="sc-button" onClick={onClose}>
              完成
            </button>
          )}
        </>
      }
    >
      <div className="sc-form">
        {creating ? (
          <div className="sc-field">
            <span>模型类型</span>
            <div className="sc-choice w-fit" role="group" aria-label="类别">
              {MODEL_TABS.filter(
                (tab) =>
                  provider.protocol !== "custom-http-image-v1" ||
                  tab.id === "image",
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => update({ category: tab.id })}
                  aria-pressed={model.category === tab.id}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between">
            <span>{getKindLabel(model.category)}模型</span>
            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              {model.enabled ? "已启用" : "已停用"}
              <CanvasSettingsSwitch
                label="启用此模型"
                checked={model.enabled}
                onChange={() => update({ enabled: !model.enabled })}
              />
            </div>
          </div>
        )}
        <div className="sc-field">
          <label htmlFor="sc-model-id">模型 ID</label>
          <div className="relative">
            <input
              id="sc-model-id"
              className="sc-input font-mono"
              autoComplete="off"
              spellCheck={false}
              placeholder="填写服务商提供的模型 ID"
              value={model.modelId}
              readOnly={!creating}
              style={{ paddingRight: creating ? 12 : 40 }}
              onChange={(event) => update({ modelId: event.target.value })}
            />
            {!creating && (
              <button
                type="button"
                className="sc-icon absolute right-1 top-1/2 -translate-y-1/2"
                aria-label={copied ? "模型 ID 已复制" : "复制模型 ID"}
                onClick={onCopy}
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
              </button>
            )}
          </div>
        </div>
        <label className="sc-field">
          显示名称
          <input
            id="model-display-name"
            className="sc-input"
            autoComplete="off"
            placeholder="留空时使用模型 ID"
            value={model.displayName}
            onChange={(e) => update({ displayName: e.target.value })}
          />
        </label>
        {model.category === "image" &&
          provider.protocol === "openai-compatible" && (
            <div className="sc-field">
              <label htmlFor="sc-model-image-api">生图接口</label>
              <select
                className="sc-select"
                id="sc-model-image-api"
                value={model.imageApiProtocol ?? "auto"}
                onChange={(event) =>
                  update({
                    imageApiProtocol: normalizeImageApiProtocol(
                      event.target.value,
                    ),
                  })
                }
              >
                {IMAGE_API_OPTIONS.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <p className="sc-hint">
                {model.imageApiProtocol
                  ? "请按中转站为此模型提供的生图接口选择。"
                  : model.modelId.trim()
                    ? `当前识别为 ${automatic}。如不兼容，可手动切换。`
                    : "填写模型 ID 后自动识别，也可手动指定接口。"}
              </p>
            </div>
          )}
        {model.category === "chat" && (
          <>
            <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-4">
              支持图片理解
              <CanvasSettingsSwitch
                label="此文本模型支持图片理解"
                checked={model.supportsVision === true}
                onChange={() =>
                  update({ supportsVision: !model.supportsVision })
                }
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="sc-field">
                对话上下文字数上限
                <input
                  className="sc-input"
                  type="number"
                  min={1000}
                  max={128000}
                  value={model.contextCharacters ?? 32000}
                  onChange={(e) =>
                    update({ contextCharacters: Number(e.target.value) })
                  }
                />
              </label>
              <label className="sc-field">
                回答 Token 上限
                <input
                  className="sc-input"
                  type="number"
                  min={256}
                  max={16384}
                  value={model.maxOutputTokens ?? 4096}
                  onChange={(e) =>
                    update({ maxOutputTokens: Number(e.target.value) })
                  }
                />
              </label>
            </div>
          </>
        )}
      </div>
    </SettingsSubdialog>
  );
}
