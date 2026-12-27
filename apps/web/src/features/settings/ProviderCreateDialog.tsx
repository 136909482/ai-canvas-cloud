import { useState } from "react";
import { SettingsSubdialog } from "@/components/toolbar/SettingsSubdialog";
import type { ProviderProtocol } from "@/types";

const protocols = [
  {
    id: "openai-compatible",
    name: "OpenAI 兼容",
    hint: "支持兼容接口和中转站，可为图片模型单独选择生图协议。",
  },
  { id: "dashscope", name: "阿里百炼", hint: "使用 DashScope 接口。" },
  {
    id: "custom-http-image-v1",
    name: "自定义服务商",
    hint: "通过 JSON 配置图片请求和结果解析。",
  },
] as const;

export function ProviderCreateDialog({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: (protocol: ProviderProtocol, name: string) => void;
}) {
  const [name, setName] = useState("");
  const [protocol, setProtocol] =
    useState<ProviderProtocol>("openai-compatible");
  return (
    <SettingsSubdialog
      title="添加服务商"
      id="sc-provider-create"
      onClose={onClose}
      initialFocus="#sc-provider-name"
      size="compact"
      footer={
        <>
          <button className="sc-button" type="button" onClick={onClose}>
            取消
          </button>
          <button
            className="sc-button sc-primary"
            type="submit"
            form="sc-provider-form"
            disabled={!name.trim()}
          >
            确定
          </button>
        </>
      }
    >
      <form
        id="sc-provider-form"
        className="sc-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) onCreate(protocol, name.trim());
        }}
      >
        <label className="sc-field">
          服务商名称
          <input
            id="sc-provider-name"
            className="sc-input"
            autoComplete="off"
            placeholder="例如 OpenAI"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <fieldset className="min-w-0">
          <legend className="mb-2 text-xs text-[var(--text-secondary)]">
            服务商类型 · 创建后不可修改
          </legend>
          {protocols.map((item) => (
            <label key={item.id} className="sc-protocol">
              <input
                type="radio"
                name="protocol"
                value={item.id}
                aria-label={item.name}
                checked={item.id === protocol}
                onChange={() => setProtocol(item.id)}
              />
              <span>
                {item.name}
                <span className="sc-hint block">{item.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </form>
    </SettingsSubdialog>
  );
}
