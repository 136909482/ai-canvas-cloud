import { useState } from "react";
import { useNavigate } from "react-router";
import { DownOutlined, PlusOutlined } from "@ant-design/icons";
import {
  ModalForm,
  ProFormSelect,
  ProFormText,
  ProTable,
} from "@ant-design/pro-components";
import {
  Alert,
  Button,
  Dropdown,
  Flex,
  Grid,
  Modal,
  Space,
  Tag,
  Typography,
} from "antd";
import type {
  AdminOfficialProviderSummary as Provider,
  AdminUpdateOfficialProviderRequest as ProviderDraft,
} from "@ai-canvas-cloud/contracts";
import { adminApi, AdminApiError } from "./api";
import { Feedback } from "./components";
import { adminPath } from "./navigation";
import { formatDateTime } from "./uiModel";

type Confirmation = {
  item: Provider;
  action: "disable" | "enable" | "delete";
};

const actionLabels = { disable: "停用", enable: "启用", delete: "删除" };
const protocolLabels = {
  "openai-compatible": "OpenAI Compatible",
  dashscope: "DashScope",
};

function related(item: Provider) {
  return item.imageModelCount + item.chatModelCount;
}

function errorMessage(error: unknown) {
  if (!(error instanceof AdminApiError) || error.status >= 500)
    return "管理服务暂时不可用，请稍后重试。";
  return error.message;
}

export function OfficialProvidersPanel({
  providers,
  loading,
  reload,
  loadFailed,
}: {
  providers: Provider[];
  loading: boolean;
  reload: () => Promise<void>;
  loadFailed: boolean;
}) {
  const navigate = useNavigate();
  const { sm, md } = Grid.useBreakpoint();
  const [editor, setEditor] = useState<Provider | "create" | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const editing = editor === "create" ? null : editor;
  const locked = busy || loading || loadFailed;
  const deleting = confirmation?.action === "delete";
  const blocked = deleting && related(confirmation.item) > 0;

  function clearFeedback() {
    setError(null);
    setNotice(null);
  }

  function openEditor(item: Provider | "create") {
    clearFeedback();
    setEditor(item);
  }

  function showModels(item: Provider) {
    void navigate(
      `${adminPath("official-generation")}?provider=${encodeURIComponent(item.id)}`,
    );
  }

  async function save(values: ProviderDraft) {
    const apiKey = values.apiKey?.trim();
    const input = {
      displayName: values.displayName.trim(),
      protocol: values.protocol,
      baseUrl: values.baseUrl.trim(),
    };
    if (
      !apiKey &&
      (!editing || input.baseUrl.replace(/\/$/, "") !== editing.baseUrl)
    ) {
      setError("新建服务商或更改服务地址时，请填写 API Key。");
      return false;
    }
    setBusy(true);
    clearFeedback();
    try {
      if (editing) {
        await adminApi.updateOfficialProvider(editing.id, {
          ...input,
          ...(apiKey ? { apiKey } : {}),
        });
      } else {
        await adminApi.createOfficialProvider({ ...input, apiKey: apiKey! });
      }
      setEditor(null);
      setNotice(
        editing
          ? "服务商配置已更新，已提交的任务沿用原配置。"
          : "服务商已创建。",
      );
      await reload();
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function testConnection(item: Provider) {
    setTesting(item.id);
    clearFeedback();
    try {
      await adminApi.testOfficialProvider(item.id);
      setNotice(`「${item.displayName}」连接测试通过。`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setTesting(null);
    }
  }

  async function confirm() {
    if (!confirmation || busy) return;
    const { item, action } = confirmation;
    if (blocked) {
      showModels(item);
      return;
    }
    setBusy(true);
    clearFeedback();
    try {
      if (action === "delete") await adminApi.deleteOfficialProvider(item.id);
      else
        await adminApi.setOfficialProviderEnabled(item.id, action === "enable");
      setNotice(`已${actionLabels[action]}服务商「${item.displayName}」。`);
      setConfirmation(null);
      await reload();
    } catch (cause) {
      setError(errorMessage(cause));
      if (
        cause instanceof AdminApiError &&
        (cause.status === 409 || cause.status === 404)
      ) {
        setConfirmation(null);
        await reload();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {!editor && !confirmation && <Feedback error={error} success={notice} />}
      <ProTable<Provider>
        rowKey="id"
        headerTitle="服务商列表"
        search={false}
        loading={loading}
        dataSource={providers}
        tableLayout="fixed"
        size={md ? "middle" : "small"}
        pagination={{
          defaultPageSize: 10,
          showSizeChanger: true,
          hideOnSinglePage: true,
        }}
        options={{
          reload: () => void reload(),
          fullScreen: !!sm,
          density: !!sm,
          setting: !!sm,
        }}
        toolBarRender={() => [
          <Button
            key="add"
            type="primary"
            icon={<PlusOutlined />}
            disabled={locked}
            onClick={() => openEditor("create")}
          >
            新建服务商
          </Button>,
        ]}
        columns={[
          {
            title: "服务商名称",
            dataIndex: "displayName",
            render: (_, item) => (
              <Flex vertical className="admin-record" gap={2}>
                <Typography.Text
                  strong
                  ellipsis={{ tooltip: item.displayName }}
                >
                  {item.displayName}
                </Typography.Text>
                <Typography.Text
                  type="secondary"
                  ellipsis={{ tooltip: item.protocol }}
                >
                  {protocolLabels[item.protocol]}
                </Typography.Text>
                {!md && (
                  <Typography.Text
                    type="secondary"
                    ellipsis={{ tooltip: item.baseUrl }}
                  >
                    {item.baseUrl}
                  </Typography.Text>
                )}
                {!sm && (
                  <Space size={4}>
                    <Tag color={item.status === "active" ? "green" : "default"}>
                      {item.status === "active" ? "启用" : "停用"}
                    </Tag>
                    <Typography.Text type="secondary">
                      {related(item)} 个模型
                    </Typography.Text>
                  </Space>
                )}
              </Flex>
            ),
          },
          {
            title: "服务地址",
            dataIndex: "baseUrl",
            ellipsis: true,
            responsive: ["md"],
          },
          {
            title: "关联模型",
            key: "modelCount",
            width: 92,
            responsive: ["sm"],
            render: (_, item) =>
              related(item) > 0 ? (
                <Button
                  className="admin-table-action"
                  type="link"
                  onClick={() => showModels(item)}
                >
                  {related(item)} 个
                </Button>
              ) : (
                <Typography.Text type="secondary">
                  {related(item)} 个
                </Typography.Text>
              ),
          },
          {
            title: "状态",
            dataIndex: "status",
            width: 80,
            responsive: ["sm"],
            render: (_, item) => (
              <Tag color={item.status === "active" ? "green" : "default"}>
                {item.status === "active" ? "启用" : "停用"}
              </Tag>
            ),
          },
          {
            title: "版本创建时间",
            dataIndex: "createdAt",
            width: 178,
            responsive: ["xl"],
            render: (_, item) => formatDateTime(item.createdAt),
          },
          {
            title: "操作",
            key: "actions",
            valueType: "option",
            width: sm ? 196 : 94,
            fixed: "right",
            render: (_, item) => {
              const action = item.status === "active" ? "disable" : "enable";
              return (
                <Space
                  direction={sm ? "horizontal" : "vertical"}
                  size={sm ? 12 : 5}
                >
                  <Button
                    type="link"
                    className="admin-table-action"
                    disabled={locked || !!testing}
                    loading={testing === item.id}
                    onClick={() => void testConnection(item)}
                  >
                    连接测试
                  </Button>
                  <Button
                    type="link"
                    className="admin-table-action"
                    disabled={locked}
                    onClick={() => openEditor(item)}
                  >
                    编辑
                  </Button>
                  <Dropdown
                    trigger={["click"]}
                    disabled={locked}
                    menu={{
                      items: [
                        {
                          key: action,
                          label: actionLabels[action],
                          onClick: () => {
                            clearFeedback();
                            setConfirmation({ item, action });
                          },
                        },
                        { type: "divider" },
                        {
                          key: "delete",
                          label: "删除",
                          danger: true,
                          onClick: () => {
                            clearFeedback();
                            setConfirmation({ item, action: "delete" });
                          },
                        },
                      ],
                    }}
                  >
                    <Button
                      type="link"
                      className="admin-table-action"
                      disabled={locked}
                    >
                      更多
                      <DownOutlined style={{ fontSize: 10 }} />
                    </Button>
                  </Dropdown>
                </Space>
              );
            },
          },
        ]}
      />
      {editor && (
        <ModalForm<ProviderDraft>
          title={editing ? "编辑服务商" : "新建服务商"}
          width={520}
          open
          initialValues={
            editing
              ? {
                  displayName: editing.displayName,
                  protocol: editing.protocol,
                  baseUrl: editing.baseUrl,
                }
              : { protocol: "openai-compatible" }
          }
          onOpenChange={(open) => {
            if (!open && !busy) {
              setEditor(null);
              setError(null);
            }
          }}
          modalProps={{ destroyOnHidden: true, maskClosable: false }}
          preserve={false}
          autoComplete="off"
          onFinish={save}
          submitter={{
            searchConfig: { submitText: editing ? "保存修改" : "创建服务商" },
          }}
        >
          <Feedback error={error} />
          <ProFormText
            name="displayName"
            label="显示名称"
            fieldProps={{ maxLength: 120 }}
            rules={[{ required: true, whitespace: true }]}
          />
          <ProFormSelect
            name="protocol"
            label="协议"
            options={Object.entries(protocolLabels).map(([value, label]) => ({
              value,
              label,
            }))}
            rules={[{ required: true }]}
          />
          <ProFormText
            name="baseUrl"
            label="HTTPS 服务地址"
            placeholder="https://"
            fieldProps={{ maxLength: 2048 }}
            rules={[
              {
                required: true,
                pattern: /^https:\/\/\S+$/i,
                message: "请填写 HTTPS 服务地址",
              },
            ]}
          />
          <ProFormText.Password
            name="apiKey"
            label="API Key"
            fieldProps={{ autoComplete: "new-password", maxLength: 1024 }}
            placeholder={editing ? "留空沿用原密钥" : "填写服务商密钥"}
            rules={[{ required: !editing, whitespace: true }]}
            extra={
              editing
                ? "更改服务地址时需要重新填写密钥。"
                : "密钥加密保存，创建后无法再次查看。"
            }
          />
          {editing && related(editing) > 0 && (
            <Alert
              type="info"
              showIcon
              message={`保存后，${related(editing)} 个关联模型将使用新配置，已提交的任务不受影响。`}
            />
          )}
        </ModalForm>
      )}
      {confirmation && (
        <Modal
          open
          title={
            blocked
              ? "请先解除模型关联"
              : `${actionLabels[confirmation.action]}服务商「${confirmation.item.displayName}」？`
          }
          okText={
            blocked
              ? "查看关联模型"
              : `确认${actionLabels[confirmation.action]}`
          }
          okButtonProps={{ danger: deleting && !blocked }}
          cancelText="取消"
          confirmLoading={busy}
          onCancel={() => {
            if (!busy) {
              setConfirmation(null);
              setError(null);
            }
          }}
          onOk={() => void confirm()}
        >
          <Feedback error={error} />
          {blocked ? (
            <>
              <p>
                「{confirmation.item.displayName}」仍关联{" "}
                {related(confirmation.item)} 个模型，暂时无法删除。
              </p>
              <p>
                请先编辑关联模型，移除该渠道或更换服务商。已归档的模型可先恢复再编辑，或直接删除。
              </p>
            </>
          ) : deleting ? (
            "删除后无法恢复此配置。已提交的任务和历史记录会保留。"
          ) : confirmation.action === "disable" ? (
            `停用后，${related(confirmation.item)} 个关联模型将跳过此服务商，其他可用渠道继续接收新请求。已提交的任务不受影响。`
          ) : (
            "启用后，关联模型中已开启的渠道可恢复接收新请求。"
          )}
        </Modal>
      )}
    </>
  );
}
