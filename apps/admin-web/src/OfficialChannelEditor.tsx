import { useState } from "react";
import {
  AutoComplete,
  Button,
  Flex,
  Form,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from "antd";
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from "lucide-react";
import {
  OFFICIAL_IMAGE_TEMPLATE_LABELS,
  resolveImageApiProtocol,
  resolveOfficialImageParameterTemplate,
  type AdminImageChannel as Channel,
  type AdminOfficialProviderSummary as Provider,
  type ImageApiProtocolSetting,
  type OfficialImageParameterTemplateSetting,
} from "@ai-canvas-cloud/contracts";
import { adminApi } from "./api";
import { IMAGE_API_LABELS } from "./officialModelFilters";
import { Feedback } from "./components";

const paths = {
  "gemini-generate-content": "/v1beta/models/{模型ID}:generateContent",
  "openai-images": "/v1/images/generations 或 /v1/images/edits",
  "openai-chat-completions": "/v1/chat/completions",
};

function ChannelFields({
  channel,
  providers,
  update,
}: {
  channel: Channel;
  providers: Provider[];
  update: (patch: Partial<Channel>, name?: string) => void;
}) {
  const [options, setOptions] = useState<{ id: string; name: string | null }[]>(
    [],
  );
  const [loading, setLoading] = useState<"test" | "list" | null>(null);
  const [feedback, setFeedback] = useState<{
    error?: string;
    success?: string;
  }>({});
  const protocol = resolveImageApiProtocol(
    channel.upstreamModelId,
    channel.imageApiProtocol,
  );
  const template = resolveOfficialImageParameterTemplate(
    channel.parameterTemplate,
    channel.upstreamModelId,
    protocol,
  );
  const active = providers.some(
    (p) => p.id === channel.providerRevisionId && p.status === "active",
  );
  async function probe(mode: "test" | "list") {
    setLoading(mode);
    setFeedback({});
    try {
      if (mode === "test") {
        await adminApi.testOfficialProvider(channel.providerRevisionId);
        setFeedback({ success: "服务商连接与鉴权正常" });
      } else {
        const { items } = await adminApi.officialProviderModels(
          channel.providerRevisionId,
        );
        setOptions(
          [...new Map(items.map((item) => [item.id, item])).values()].sort(
            (a, b) => a.id.localeCompare(b.id),
          ),
        );
        setFeedback({
          success: items.length
            ? `已获取 ${items.length} 个模型`
            : "未返回模型，请手动输入上游模型 ID",
        });
      }
    } catch {
      setFeedback({
        error:
          mode === "test"
            ? "连接测试失败，请检查服务地址和密钥。"
            : "获取目录失败，可手动输入模型 ID。",
      });
    } finally {
      setLoading(null);
    }
  }
  return (
    <div style={{ padding: "12px 14px 0", borderTop: "1px solid #f0f0f0" }}>
      <Feedback
        error={feedback.error ?? null}
        success={feedback.success ?? null}
      />
      <Form.Item label="服务商" required style={{ marginBottom: 12 }}>
        <Space.Compact style={{ width: "100%" }}>
          <Select
            aria-label="服务商"
            showSearch
            optionFilterProp="label"
            value={channel.providerRevisionId || undefined}
            placeholder="选择服务商"
            style={{ flex: 1, minWidth: 0 }}
            options={providers.map((p) => ({
              value: p.id,
              label:
                p.displayName + (p.status === "disabled" ? "（已停用）" : ""),
              disabled: p.status === "disabled",
            }))}
            onChange={(providerRevisionId) => update({ providerRevisionId })}
          />
          <Button
            loading={loading === "test"}
            disabled={!active || loading === "list"}
            onClick={() => void probe("test")}
          >
            连接测试
          </Button>
        </Space.Compact>
      </Form.Item>
      <Form.Item label="上游模型 ID" required style={{ marginBottom: 12 }}>
        <Space.Compact style={{ width: "100%" }}>
          <AutoComplete
            aria-label="上游模型 ID"
            showSearch
            value={channel.upstreamModelId || undefined}
            placeholder="选择或输入模型 ID"
            options={options.map((o) => ({
              value: o.id,
              label: o.name ? `${o.name} (${o.id})` : o.id,
            }))}
            onChange={(upstreamModelId) => update({ upstreamModelId })}
            onSelect={(id) =>
              update(
                { upstreamModelId: id },
                options.find((o) => o.id === id)?.name ?? id,
              )
            }
            style={{ flex: 1, minWidth: 0 }}
          />
          <Button
            loading={loading === "list"}
            disabled={!active || loading === "test"}
            onClick={() => void probe("list")}
          >
            获取模型
          </Button>
        </Space.Compact>
      </Form.Item>
      <Flex gap={12} wrap>
        <Form.Item
          label="生图接口"
          style={{ flex: "1 1 200px", marginBottom: 8 }}
        >
          <Select<ImageApiProtocolSetting>
            aria-label="生图接口"
            value={channel.imageApiProtocol}
            options={(
              Object.keys(IMAGE_API_LABELS) as ImageApiProtocolSetting[]
            ).map((value) => ({ value, label: IMAGE_API_LABELS[value] }))}
            onChange={(imageApiProtocol) =>
              update({
                imageApiProtocol,
                parameterTemplate:
                  channel.parameterTemplate === "gpt-image" &&
                  resolveImageApiProtocol(
                    channel.upstreamModelId,
                    imageApiProtocol,
                  ) !== "openai-images"
                    ? "auto"
                    : channel.parameterTemplate,
              })
            }
          />
        </Form.Item>
        <Form.Item
          label="参数模板"
          style={{ flex: "1 1 190px", marginBottom: 8 }}
        >
          <Select<OfficialImageParameterTemplateSetting>
            aria-label="参数模板"
            value={channel.parameterTemplate}
            options={(
              Object.keys(
                OFFICIAL_IMAGE_TEMPLATE_LABELS,
              ) as OfficialImageParameterTemplateSetting[]
            ).map((value) => ({
              value,
              label: OFFICIAL_IMAGE_TEMPLATE_LABELS[value],
              disabled: value === "gpt-image" && protocol !== "openai-images",
            }))}
            onChange={(parameterTemplate) => update({ parameterTemplate })}
          />
        </Form.Item>
      </Flex>
      <Typography.Paragraph
        type="secondary"
        style={{ fontSize: 12, overflowWrap: "anywhere" }}
      >
        {OFFICIAL_IMAGE_TEMPLATE_LABELS[template]} · {paths[protocol]}
        {protocol !== "openai-images" && " · 不支持蒙版、画质或背景参数"}
      </Typography.Paragraph>
    </div>
  );
}

export function OfficialChannelEditor({
  channels,
  providers,
  onChange,
}: {
  channels: Channel[];
  providers: Provider[];
  onChange: (channels: Channel[], name?: string) => void;
}) {
  const [selected, setSelected] = useState(0);
  function move(from: number, to: number) {
    if (
      from === to ||
      from < 0 ||
      to < 0 ||
      from >= channels.length ||
      to >= channels.length
    )
      return;
    const list = [...channels];
    list.splice(to, 0, ...list.splice(from, 1));
    onChange(list);
    setSelected(to);
  }
  function add() {
    const available = providers.filter((p) => p.status === "active");
    const next =
      available.find(
        (p) => !channels.some((c) => c.providerRevisionId === p.id),
      ) ?? available[0];
    if (!next) return;
    onChange([
      ...channels,
      {
        providerRevisionId: next.id,
        upstreamModelId: channels[0]?.upstreamModelId ?? "",
        imageApiProtocol: "auto",
        parameterTemplate: "auto",
        enabled: true,
      },
    ]);
    setSelected(channels.length);
  }
  return (
    <Flex vertical gap={10} style={{ marginBottom: 20 }}>
      <Flex justify="space-between" align="center" wrap gap={6}>
        <Typography.Text strong>关联渠道 · 按优先级切换</Typography.Text>
        <Button
          icon={<Plus size={15} />}
          onClick={add}
          disabled={
            channels.length >= 12 ||
            !providers.some((p) => p.status === "active")
          }
        >
          添加渠道
        </Button>
      </Flex>
      <Typography.Text type="secondary" style={{ fontSize: 13 }}>
        按顺序调用，成功即停止。超时或结果未确认时不重复生成。连续失败 3
        次的渠道暂停 5 分钟。
      </Typography.Text>
      {channels.map((channel, i) => {
        const provider = providers.find(
          (p) => p.id === channel.providerRevisionId,
        );
        const open = i === selected;
        const update = (patch: Partial<Channel>, name?: string) =>
          onChange(
            channels.map((c, index) => (index === i ? { ...c, ...patch } : c)),
            name,
          );
        return (
          <div
            key={i}
            style={{
              border: "1px solid " + (open ? "#91caff" : "#e4e7eb"),
              borderRadius: 8,
              overflow: "hidden",
            }}
            onDragOver={(event) => {
              if (
                event.dataTransfer.types.includes("application/x-channel-index")
              )
                event.preventDefault();
            }}
            onDrop={(event) => {
              const source = event.dataTransfer.getData(
                "application/x-channel-index",
              );
              if (source) {
                event.preventDefault();
                move(Number(source), i);
              }
            }}
          >
            <Flex
              gap={6}
              wrap
              align="center"
              style={{
                padding: "9px 10px",
                background: open ? "#f0f7ff" : "#fafafa",
              }}
            >
              <span
                draggable
                onDragStart={(event) =>
                  event.dataTransfer.setData(
                    "application/x-channel-index",
                    String(i),
                  )
                }
                title="拖动排序"
                style={{ cursor: "grab", color: "#8390a0", display: "flex" }}
              >
                <GripVertical size={17} />
              </span>
              <Button
                type="text"
                size="small"
                aria-expanded={open}
                onClick={() => setSelected(i)}
                style={{
                  flex: "1 1 155px",
                  justifyContent: "start",
                  minWidth: 0,
                  overflow: "hidden",
                  paddingInline: 0,
                }}
              >
                <Tag color={open ? "blue" : undefined} style={{ margin: 0 }}>
                  {i + 1}
                </Tag>
                <Typography.Text ellipsis strong>
                  {provider?.displayName ?? "选择服务商"}
                </Typography.Text>
                <Typography.Text ellipsis type="secondary">
                  {channel.upstreamModelId}
                </Typography.Text>
              </Button>
              {provider?.status === "disabled" && <Tag>服务商停用</Tag>}
              <Space size={2}>
                <Switch
                  size="small"
                  aria-label={`启用渠道 ${i + 1}`}
                  checked={channel.enabled}
                  onChange={(enabled) => update({ enabled })}
                />
                <Button
                  type="text"
                  size="small"
                  aria-label={`上移渠道 ${i + 1}`}
                  disabled={i === 0}
                  icon={<ArrowUp size={15} />}
                  onClick={() => move(i, i - 1)}
                />
                <Button
                  type="text"
                  size="small"
                  aria-label={`下移渠道 ${i + 1}`}
                  disabled={i === channels.length - 1}
                  icon={<ArrowDown size={15} />}
                  onClick={() => move(i, i + 1)}
                />
                <Button
                  type="text"
                  size="small"
                  danger
                  aria-label={`移除渠道 ${i + 1}`}
                  disabled={channels.length === 1}
                  icon={<Trash2 size={15} />}
                  onClick={() => {
                    onChange(channels.filter((_, index) => index !== i));
                    setSelected(Math.min(i, channels.length - 2));
                  }}
                />
              </Space>
            </Flex>
            {open && (
              <ChannelFields
                key={channel.providerRevisionId}
                channel={channel}
                providers={providers}
                update={update}
              />
            )}
          </div>
        );
      })}
      {!channels.some(
        (c) =>
          c.enabled &&
          providers.some(
            (p) => p.id === c.providerRevisionId && p.status === "active",
          ),
      ) && (
        <Typography.Text type="warning">
          没有可用渠道，保存后用户将看不到此模型。
        </Typography.Text>
      )}
    </Flex>
  );
}
