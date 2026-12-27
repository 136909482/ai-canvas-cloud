import { useCallback, useEffect, useState } from "react";
import type {
  AdminOfficialChatModel,
  AdminOfficialProviderSummary,
  AdminSaveOfficialChatModel,
} from "@ai-canvas-cloud/contracts";
import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
} from "antd";
import { Pencil, Plus, RefreshCw } from "lucide-react";
import { adminApi } from "./api";
import { PageHeader } from "./components";

const empty = (): AdminSaveOfficialChatModel => ({
  providerRevisionId: "",
  publicName: "",
  upstreamModelId: "",
  supportsVision: false,
  contextCharacters: 32000,
  maxOutputTokens: 4096,
  price: 1,
  status: "disabled",
});
export function OfficialChatModelsPanel({
  providers,
}: {
  providers: AdminOfficialProviderSummary[];
}) {
  const [models, setModels] = useState<AdminOfficialChatModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState(empty);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setModels((await adminApi.officialChatModels()).items);
      setError(null);
    } catch {
      setError("读取文本模型失败，请重试");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const save = async () => {
    if (
      !draft.providerRevisionId ||
      !draft.publicName.trim() ||
      !draft.upstreamModelId.trim()
    ) {
      setError("请填写服务商、名称和模型 ID");
      return;
    }
    setBusy(true);
    try {
      await adminApi.saveOfficialChatModel(editing, draft);
      setOpen(false);
      await load();
    } catch {
      setError("保存失败，请检查模型配置后重试");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="surface-section">
      <PageHeader
        title="官方对话模型"
        description="用于画布 AI 侧栏，每次回答固定积分；模型价格与限制在请求创建时锁定。"
        extra={
          <Space>
            <Button icon={<RefreshCw size={15} />} onClick={() => void load()}>
              刷新
            </Button>
            <Button
              type="primary"
              icon={<Plus size={15} />}
              disabled={!providers.length}
              onClick={() => {
                setEditing(null);
                setDraft({
                  ...empty(),
                  providerRevisionId: providers[0]?.id ?? "",
                });
                setOpen(true);
              }}
            >
              新建文本模型
            </Button>
          </Space>
        }
      />
      {error ? (
        <Alert
          type="error"
          showIcon
          message={error}
          closable
          onClose={() => setError(null)}
        />
      ) : null}
      <Table
        rowKey="id"
        loading={loading}
        dataSource={models}
        pagination={{ pageSize: 20 }}
        scroll={{ x: 800 }}
        columns={[
          { title: "名称", dataIndex: "name" },
          { title: "服务商", dataIndex: "providerName" },
          { title: "模型 ID", dataIndex: "upstreamModelId", ellipsis: true },
          {
            title: "识图",
            render: (_, model) => (model.supportsVision ? "支持" : "不支持"),
          },
          { title: "积分 / 次", dataIndex: "price" },
          { title: "上下文字数", dataIndex: "contextCharacters" },
          { title: "输出 Token", dataIndex: "maxOutputTokens" },
          {
            title: "状态",
            render: (_, model) => (
              <Tag color={model.status === "active" ? "green" : "default"}>
                {model.status === "active" ? "启用" : "停用"}
              </Tag>
            ),
          },
          {
            title: "操作",
            render: (_, model) => (
              <Button
                icon={<Pencil size={14} />}
                onClick={() => {
                  setEditing(model.id);
                  setDraft({
                    providerRevisionId: model.providerRevisionId,
                    publicName: model.name,
                    upstreamModelId: model.upstreamModelId,
                    supportsVision: model.supportsVision,
                    contextCharacters: model.contextCharacters,
                    maxOutputTokens: model.maxOutputTokens,
                    price: model.price,
                    status: model.status,
                  });
                  setOpen(true);
                }}
              >
                编辑
              </Button>
            ),
          },
        ]}
      />
      <Modal
        title={editing ? "编辑官方文本模型" : "新建官方文本模型"}
        open={open}
        onCancel={() => {
          if (!busy) setOpen(false);
        }}
        onOk={() => void save()}
        confirmLoading={busy}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        {error ? <Alert type="error" message={error} /> : null}
        <Form layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item label="服务商修订" required>
            <Select
              value={draft.providerRevisionId}
              options={providers.map((provider) => ({
                value: provider.id,
                label: provider.displayName,
              }))}
              onChange={(value) =>
                setDraft({ ...draft, providerRevisionId: value })
              }
            />
          </Form.Item>
          <Form.Item label="公开名称" required>
            <Input
              value={draft.publicName}
              maxLength={120}
              onChange={(event) =>
                setDraft({ ...draft, publicName: event.target.value })
              }
            />
          </Form.Item>
          <Form.Item label="上游模型 ID" required>
            <Input
              value={draft.upstreamModelId}
              maxLength={256}
              onChange={(event) =>
                setDraft({ ...draft, upstreamModelId: event.target.value })
              }
            />
          </Form.Item>
          <Space wrap>
            <Form.Item label="每次回答积分">
              <InputNumber
                min={1}
                max={1000000}
                precision={0}
                value={draft.price}
                onChange={(value) => setDraft({ ...draft, price: value ?? 1 })}
              />
            </Form.Item>
            <Form.Item label="上下文字数上限">
              <InputNumber
                min={1000}
                max={128000}
                precision={0}
                value={draft.contextCharacters}
                onChange={(value) =>
                  setDraft({ ...draft, contextCharacters: value ?? 32000 })
                }
              />
            </Form.Item>
            <Form.Item label="输出 Token 上限">
              <InputNumber
                min={256}
                max={16384}
                precision={0}
                value={draft.maxOutputTokens}
                onChange={(value) =>
                  setDraft({ ...draft, maxOutputTokens: value ?? 4096 })
                }
              />
            </Form.Item>
          </Space>
          <Space size={30}>
            <Form.Item label="图片理解">
              <Switch
                checked={draft.supportsVision}
                onChange={(checked) =>
                  setDraft({ ...draft, supportsVision: checked })
                }
              />
            </Form.Item>
            <Form.Item label="模型启用">
              <Switch
                checked={draft.status === "active"}
                onChange={(checked) =>
                  setDraft({
                    ...draft,
                    status: checked ? "active" : "disabled",
                  })
                }
              />
            </Form.Item>
          </Space>
        </Form>
      </Modal>
    </section>
  );
}
