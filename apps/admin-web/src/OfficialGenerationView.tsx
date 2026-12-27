import { useCallback, useEffect, useRef, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import { adminBreadcrumb } from "./adminBreadcrumb";
import { ADMIN_PAGES, adminPath, officialTabRedirect } from "./navigation";
import { PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import {
  DrawerForm,
  ModalForm,
  PageContainer,
  ProCard,
  ProForm,
  ProFormDigit,
  ProFormText,
  ProTable,
  type ProFormInstance,
} from "@ant-design/pro-components";
import { OfficialProvidersPanel } from "./OfficialProvidersPanel";
import { OfficialChannelEditor } from "./OfficialChannelEditor";
import {
  IMAGE_API_LABELS,
  modelChannels,
  matchesModel,
  type ModelFilters,
} from "./officialModelFilters";
import { useCan } from "@refinedev/core";
import type {
  AdminCreditSettings,
  AdminDeleteOfficialModelRequest,
  AdminOfficialModel,
  AdminOfficialProviderSummary,
  AdminRedemptionBatch,
  AdminImageChannel,
} from "@ai-canvas-cloud/contracts";
import { OFFICIAL_IMAGE_TEMPLATE_LABELS } from "@ai-canvas-cloud/contracts";
import {
  Button,
  Checkbox,
  Alert,
  Divider,
  Form,
  Input,
  InputNumber,
  Modal,
  Flex,
  Grid,
  Popconfirm,
  Space,
  Switch,
  Typography,
  Tag,
} from "antd";
import { Download } from "lucide-react";
import { adminApi, AdminApiError } from "./api";
import { AccessDenied, Feedback } from "./components";
import { formatDateTime } from "./uiModel";

type GenerationView = "official-generation" | "providers" | "credits" | "codes";

type BatchDraft = {
  creditAmount: number;
  codeCount: number;
  expiresAt?: string;
  note?: string;
};

function priceLabel(item: AdminOfficialModel) {
  return `${item.prices["1K"] ?? "-"} / ${item.prices["2K"] ?? "-"} / ${item.prices["4K"] ?? "-"}`;
}

function message(error: unknown) {
  if (error instanceof AdminApiError && error.status >= 500)
    return "管理服务暂时不可用，请稍后重试";
  return error instanceof AdminApiError
    ? error.message
    : "请求未完成，请稍后重试";
}

type DeleteTarget =
  | { kind: "provider"; id: string; name: string }
  | (AdminDeleteOfficialModelRequest & {
      id: string;
      name: string;
      providerName: string;
    });

type ModelDraft = {
  publicName: string;
  channels: AdminImageChannel[];
  generate: boolean;
  edit: boolean;
  references: boolean;
  price1K: number | null;
  price2K: number | null;
  price4K: number | null;
};

function emptyModelDraft(providerRevisionId = ""): ModelDraft {
  return {
    publicName: "",
    channels: [
      {
        providerRevisionId,
        upstreamModelId: "",
        imageApiProtocol: "auto",
        parameterTemplate: "auto",
        enabled: true,
      },
    ],
    generate: true,
    edit: false,
    references: false,
    price1K: 1,
    price2K: 1,
    price4K: 1,
  };
}

export function OfficialGenerationView({ view }: { view: GenerationView }) {
  const [params] = useSearchParams();
  const providerId = params.get("provider") || undefined;
  const redirect =
    view === "official-generation" && officialTabRedirect(params.get("tab"));
  if (redirect) return <Navigate to={redirect} replace />;
  return (
    <GenerationPage
      key={`${view}:${providerId ?? ""}`}
      view={view}
      providerId={providerId}
    />
  );
}

function GenerationPage({
  view,
  providerId,
}: {
  view: GenerationView;
  providerId?: string;
}) {
  const initialFilters: ModelFilters = providerId
    ? { providerRevisionId: providerId, status: "any" }
    : {};
  const [filters, setFilters] = useState<ModelFilters>(initialFilters);
  const navigate = useNavigate();
  const tab = view === "official-generation" ? "models" : view;
  const { data: access, isLoading: accessLoading } = useCan({
    resource: "official-generation",
    action: "official_generation.write",
  });
  const [providers, setProviders] = useState<AdminOfficialProviderSummary[]>(
    [],
  );
  const [models, setModels] = useState<AdminOfficialModel[]>([]);
  const [settings, setSettings] = useState<AdminCreditSettings | null>(null);
  const [batches, setBatches] = useState<AdminRedemptionBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [modelDraft, setModelDraft] = useState<ModelDraft>(emptyModelDraft());
  const [editingModel, setEditingModel] = useState<AdminOfficialModel | null>(
    null,
  );
  const searchRef = useRef<ProFormInstance>(undefined);
  const [modelArchiveTarget, setModelArchiveTarget] =
    useState<AdminOfficialModel | null>(null);
  const [modelArchiveError, setModelArchiveError] = useState<string | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const visibleModels = models.filter((item) => matchesModel(item, filters));
  const [signupBonus, setSignupBonus] = useState(0);
  const requestId = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { md, sm, lg } = Grid.useBreakpoint();

  const load = useCallback(async () => {
    const id = ++requestId.current;
    if (!access?.can) return;
    setLoading(true);
    setLoadError(null);
    try {
      if (tab === "models") {
        const [list, revisions] = await Promise.allSettled([
          adminApi.officialModels(),
          adminApi.officialProviders(),
        ]);
        if (requestId.current !== id) return;
        setProviders(
          revisions.status === "fulfilled" ? revisions.value.items : [],
        );
        setModels(list.status === "fulfilled" ? list.value.items : []);
        if (list.status === "rejected")
          setLoadError("模型列表加载失败，请稍后刷新。");
        else if (revisions.status === "rejected")
          setLoadError("服务商列表加载失败，暂时无法新建或编辑模型。");
      } else if (tab === "providers") {
        const list = await adminApi.officialProviders();
        if (requestId.current === id) setProviders(list.items);
      } else if (tab === "credits") {
        const value = await adminApi.creditSettings();
        if (requestId.current !== id) return;
        setSettings(value);
        setSignupBonus(value.signupBonus);
      } else {
        const list = await adminApi.redemptionBatches();
        if (requestId.current === id) setBatches(list.items);
      }
    } catch {
      if (requestId.current === id) setLoadError("数据加载失败，请稍后刷新。");
    } finally {
      if (requestId.current === id) setLoading(false);
    }
  }, [access?.can, tab]);

  useEffect(() => {
    setError(null);
    setNotice(null);
    void load();
  }, [load]);

  useEffect(() => {
    if (tab === "models") searchRef.current?.setFieldsValue(filters);
  }, [filters, tab]);

  async function createModel() {
    const publicName = modelDraft.publicName.trim();
    const channels = modelDraft.channels.map((c) => ({
      ...c,
      upstreamModelId: c.upstreamModelId.trim(),
    }));
    const first = channels[0];
    if (
      !first ||
      !publicName ||
      channels.some((c) => !c.providerRevisionId || !c.upstreamModelId)
    ) {
      setError("请填写公开名称，并为每个渠道选择服务商和填写上游模型 ID");
      return;
    }
    const key = (c: AdminImageChannel) =>
      JSON.stringify([
        c.providerRevisionId,
        c.upstreamModelId.trim().toLowerCase(),
      ]);
    if (new Set(channels.map(key)).size !== channels.length) {
      setError("同一服务商不能重复添加相同的上游模型 ID");
      return;
    }
    if (
      models.some(
        (item) =>
          item.id !== editingModel?.id &&
          modelChannels(item).some((c) =>
            channels.some((channel) => key(c) === key(channel)),
          ),
      )
    ) {
      setError("该服务商的上游模型 ID 已关联其他官方模型");
      return;
    }
    if (!modelDraft.generate && !modelDraft.edit) {
      setError("请至少勾选文生图或图片编辑中的一项");
      return;
    }
    const prices = [modelDraft.price1K, modelDraft.price2K, modelDraft.price4K];
    if (
      prices.every((price) => price === null) ||
      prices.some(
        (price) =>
          price !== null &&
          (!Number.isInteger(price) || price < 1 || price > 1000000),
      )
    ) {
      setError(
        "请至少开放一种分辨率，积分须为 1 至 1000000 的整数，留空表示未开放。",
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const input = {
        publicName,
        providerRevisionId: first.providerRevisionId,
        upstreamModelId: first.upstreamModelId,
        imageApiProtocol: first.imageApiProtocol,
        parameterTemplate: first.parameterTemplate,
        primaryEnabled: first.enabled,
        fallbackChannels: channels.slice(1),
        capabilities: {
          generate: modelDraft.generate,
          edit: modelDraft.edit,
          references: modelDraft.references,
        },
        prices: {
          "1K": modelDraft.price1K,
          "2K": modelDraft.price2K,
          "4K": modelDraft.price4K,
        },
        status: editingModel?.status ?? "active",
      } as const;
      const saved = editingModel
        ? await adminApi.updateOfficialModel(editingModel.id, {
            ...input,
            expectedUpdatedAt: editingModel.updatedAt,
          })
        : await adminApi.createOfficialModel(input);
      setModels((items) =>
        editingModel
          ? items.map((item) => (item.id === saved.id ? saved : item))
          : [saved, ...items],
      );
      setModelOpen(false);
      setEditingModel(null);
      setModelDraft(emptyModelDraft());
      setNotice(editingModel ? "官方模型已更新" : "官方模型已创建");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  function openNewModel() {
    setEditingModel(null);
    setModelDraft(
      emptyModelDraft(
        linkedProvider?.status === "active"
          ? linkedProvider.id
          : (activeProvider?.id ?? ""),
      ),
    );
    setError(null);
    setNotice(null);
    setModelOpen(true);
  }

  function openEditModel(item: AdminOfficialModel) {
    setEditingModel(item);
    setModelDraft({
      publicName: item.name,
      channels: modelChannels(item),
      generate: item.capabilities.generate,
      edit: item.capabilities.edit,
      references: item.capabilities.references,
      price1K: item.prices["1K"],
      price2K: item.prices["2K"],
      price4K: item.prices["4K"],
    });
    setError(null);
    setNotice(null);
    setModelOpen(true);
  }

  async function toggleModel(model: AdminOfficialModel, active: boolean) {
    setTogglingId(model.id);
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const updated = await adminApi.updateOfficialModel(model.id, {
        expectedUpdatedAt: model.updatedAt,
        status: active ? "active" : "disabled",
      });
      setModels((items) =>
        items.map((item) => (item.id === model.id ? updated : item)),
      );
    } catch (cause) {
      setError(message(cause));
    } finally {
      setTogglingId(null);
      setBusy(false);
    }
  }

  function requestDeletion(target: DeleteTarget) {
    setNotice(null);
    setError(null);
    setDeleteError(null);
    setDeleteTarget(target);
  }

  async function confirmDeletion() {
    if (!deleteTarget || busy) return;
    setBusy(true);
    setDeleteError(null);
    try {
      if (deleteTarget.kind === "provider") {
        await adminApi.deleteOfficialProvider(deleteTarget.id);
        setDeleteTarget(null);
        void navigate(adminPath("providers"), { replace: true });
        return;
      }
      const { id, kind, providerRevisionId, name } = deleteTarget;
      await adminApi.deleteOfficialModel(
        id,
        deleteTarget.kind === "image"
          ? {
              providerRevisionId,
              kind: "image",
              expectedUpdatedAt: deleteTarget.expectedUpdatedAt,
            }
          : { providerRevisionId, kind: "chat" },
      );
      setDeleteTarget(null);
      if (!linkedProvider)
        setNotice(`已删除模型「${name}」，已解除与服务商的关联。`);
      setModels((items) =>
        items.filter((item) => kind !== "image" || item.id !== id),
      );
      await load();
    } catch (cause) {
      if (
        cause instanceof AdminApiError &&
        (cause.status === 404 || cause.status === 409)
      ) {
        setDeleteTarget(null);
        setError(message(cause));
        await load();
      } else setDeleteError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function confirmModelArchive() {
    if (!modelArchiveTarget || busy) return;
    const { id, archivedAt } = modelArchiveTarget;
    setBusy(true);
    setModelArchiveError(null);
    setError(null);
    setNotice(null);
    try {
      const next = await adminApi.setOfficialModelArchived(
        id,
        !archivedAt,
        modelArchiveTarget.updatedAt,
      );
      setModels((items) => items.map((item) => (item.id === id ? next : item)));
      setModelArchiveTarget(null);
      setNotice(archivedAt ? "模型已恢复，当前为停用状态" : "模型已归档");
    } catch (cause) {
      setModelArchiveError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function saveSignupBonus() {
    setBusy(true);
    setError(null);
    try {
      const next = await adminApi.updateCreditSettings({ signupBonus });
      setSettings(next);
      setNotice("新用户注册赠送规则已更新");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function createBatch(batchDraft: BatchDraft) {
    const id = requestId.current;
    setBusy(true);
    setError(null);
    try {
      const created = await adminApi.createRedemptionBatch({
        creditAmount: batchDraft.creditAmount,
        codeCount: batchDraft.codeCount,
        expiresAt: batchDraft.expiresAt
          ? new Date(batchDraft.expiresAt).toISOString()
          : null,
        note: batchDraft.note?.trim() || null,
      });
      setBatchOpen(false);
      setCodes(created.codes);
      setNotice("兑换码已生成，请立即下载。关闭后无法再次查看明文。");
      if (id === requestId.current) await load();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  function downloadCodes() {
    if (!codes) return;
    const url = URL.createObjectURL(
      new Blob([`${codes.join("\n")}\n`], { type: "text/plain;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `ai-canvas-redemption-codes-${Date.now()}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  if (!accessLoading && access && !access.can) {
    return <AccessDenied message="当前角色无权管理官方模型与积分" />;
  }

  const tableOptions = {
    reload: () => void load(),
    fullScreen: !!sm,
    density: !!sm,
    setting: !!sm,
  };
  const pagination = {
    defaultPageSize: 10,
    showSizeChanger: true,
    hideOnSinglePage: true,
  };
  const linkedProvider = providers.find(
    (item) => item.id === filters.providerRevisionId,
  );
  // Filters such as "archived" can hide other models that still block deletion.
  const linkedCount = linkedProvider
    ? models.filter((item) =>
        modelChannels(item).some(
          (c) => c.providerRevisionId === linkedProvider.id,
        ),
      ).length + linkedProvider.chatModelCount
    : 0;
  const activeProvider = providers.find((item) => item.status === "active");
  const disabledProviders = new Set(
    providers
      .filter((item) => item.status === "disabled")
      .map((item) => item.id),
  );
  const providerOptions = providers.map((item) => ({
    value: item.id,
    label:
      item.status === "disabled"
        ? item.displayName + "（已停用）"
        : item.displayName,
  }));
  return (
    <PageContainer
      title={ADMIN_PAGES[view].label}
      breadcrumb={{ items: adminBreadcrumb(view) }}
    >
      {loadError && (
        <Alert
          className="page-feedback"
          type="error"
          showIcon
          message={loadError}
          action={
            <Button size="small" onClick={() => void load()}>
              重试
            </Button>
          }
        />
      )}
      {tab !== "providers" && !modelOpen && !batchOpen && (
        <Feedback error={error} success={notice} />
      )}
      {tab === "models" && (
        <>
          {linkedProvider && !loadError && !loading && (
            <Alert
              className="page-feedback"
              type={linkedCount ? "info" : "success"}
              showIcon
              message={
                linkedCount
                  ? `「${linkedProvider.displayName}」还关联 ${linkedCount} 个模型`
                  : `「${linkedProvider.displayName}」已无关联模型`
              }
              action={
                <Space wrap>
                  <Button
                    size="small"
                    onClick={() => void navigate(adminPath("providers"))}
                  >
                    返回服务商列表
                  </Button>
                  {linkedCount === 0 && (
                    <Button
                      size="small"
                      danger
                      disabled={busy}
                      onClick={() =>
                        requestDeletion({
                          kind: "provider",
                          id: linkedProvider.id,
                          name: linkedProvider.displayName,
                        })
                      }
                    >
                      删除服务商
                    </Button>
                  )}
                </Space>
              }
            />
          )}
          {!!linkedProvider?.linkedChatModels?.length && (
            <ProTable<{ id: string; name: string }>
              rowKey="id"
              className="page-feedback"
              headerTitle="关联对话模型"
              dataSource={linkedProvider.linkedChatModels}
              search={false}
              options={false}
              pagination={pagination}
              size="small"
              columns={[
                { title: "模型名称", dataIndex: "name" },
                {
                  title: "操作",
                  width: 90,
                  key: "action",
                  render: (_, item) => (
                    <Button
                      type="link"
                      danger
                      className="admin-table-action"
                      disabled={busy || loading}
                      onClick={() =>
                        requestDeletion({
                          id: item.id,
                          name: item.name,
                          providerRevisionId: linkedProvider.id,
                          providerName: linkedProvider.displayName,
                          kind: "chat",
                        })
                      }
                    >
                      删除
                    </Button>
                  ),
                },
              ]}
            />
          )}
          {!linkedProvider && !activeProvider && !loading && !loadError && (
            <Alert
              className="page-feedback"
              type="info"
              showIcon
              message="请先添加或启用服务商，再创建模型。"
              action={
                <Button
                  size="small"
                  onClick={() => void navigate(adminPath("providers"))}
                >
                  配置服务商
                </Button>
              }
            />
          )}
          <ProTable<AdminOfficialModel, ModelFilters>
            key="models"
            rowKey="id"
            headerTitle="图片模型"
            toolbar={{
              subTitle: sm ? `共 ${visibleModels.length} 个` : undefined,
            }}
            toolBarRender={() => [
              <Button
                key="new"
                type="primary"
                icon={<PlusOutlined />}
                disabled={!activeProvider || busy || loading || !!loadError}
                onClick={openNewModel}
              >
                新建模型
              </Button>,
            ]}
            formRef={searchRef}
            search={{
              labelWidth: "auto",
              span: lg ? (providerId ? 8 : 6) : sm ? 12 : 24,
              searchGutter: sm ? [20, 16] : [16, 12],
            }}
            onSubmit={(values) =>
              setFilters(
                providerId
                  ? { ...values, providerRevisionId: providerId }
                  : values,
              )
            }
            onReset={() => setFilters(initialFilters)}
            loading={loading}
            options={tableOptions}
            pagination={pagination}
            dataSource={visibleModels}
            tableLayout="fixed"
            scroll={lg && !providerId ? { x: 800 } : undefined}
            size={md ? "middle" : "small"}
            locale={{
              emptyText:
                linkedProvider && linkedCount === 0
                  ? "暂无关联图片模型"
                  : "暂无符合条件的模型",
            }}
            columns={[
              {
                title: "关键词",
                dataIndex: "keyword",
                hideInTable: true,
                fieldProps: {
                  placeholder: "名称或上游 ID",
                  allowClear: true,
                },
              },
              {
                title: "服务商",
                dataIndex: "providerRevisionId",
                search: providerId ? false : undefined,
                hideInTable: true,
                valueType: "select",
                fieldProps: {
                  options: providerOptions,
                  placeholder: "全部服务商",
                  showSearch: true,
                  optionFilterProp: "label",
                },
              },
              {
                title: "状态",
                dataIndex: "status",
                hideInTable: true,
                valueType: "select",
                initialValue: providerId ? "any" : "all",
                fieldProps: { allowClear: false },
                valueEnum: {
                  all: "未归档",
                  any: "全部（含归档）",
                  active: "已启用",
                  disabled: "已停用",
                  archived: "已归档",
                },
              },
              {
                title: "模型名称",
                dataIndex: "name",
                search: false,
                render: (_, item) => (
                  <Flex className="admin-record" vertical gap={2}>
                    <Typography.Text strong ellipsis={{ tooltip: item.name }}>
                      {item.name}
                    </Typography.Text>
                    <Typography.Text
                      type="secondary"
                      ellipsis={{ tooltip: item.upstreamModelId }}
                    >
                      {item.upstreamModelId}
                    </Typography.Text>
                    {!lg && (
                      <Typography.Text type="secondary">
                        {modelChannels(item).length > 1
                          ? `${modelChannels(item).length} 个渠道`
                          : item.providerName}{" "}
                        · {IMAGE_API_LABELS[item.imageApiProtocol]} ·{" "}
                        {
                          OFFICIAL_IMAGE_TEMPLATE_LABELS[
                            item.parameterTemplate ?? "generic"
                          ]
                        }
                      </Typography.Text>
                    )}
                    {!sm && (
                      <Typography.Text type="secondary">
                        {priceLabel(item)} 积分
                      </Typography.Text>
                    )}
                  </Flex>
                ),
              },
              {
                title: "服务商",
                dataIndex: "providerName",
                width: 150,
                render: (_, item) => (
                  <Flex vertical gap={2}>
                    {modelChannels(item).map((c, i) => (
                      <Typography.Text
                        key={i}
                        type={
                          !c.enabled ||
                          disabledProviders.has(c.providerRevisionId)
                            ? "secondary"
                            : undefined
                        }
                        ellipsis={{ tooltip: c.upstreamModelId }}
                      >
                        {i + 1} ·{" "}
                        {providers.find((p) => p.id === c.providerRevisionId)
                          ?.displayName ?? item.providerName}
                        {!c.enabled ||
                        disabledProviders.has(c.providerRevisionId)
                          ? "（停用）"
                          : ""}
                      </Typography.Text>
                    ))}
                  </Flex>
                ),
                search: false,
                responsive: ["lg"],
              },
              {
                title: "生图接口 / 参数模板",
                dataIndex: "parameterTemplate",
                width: 164,
                search: false,
                responsive: ["lg"],
                render: (_, item) => (
                  <Flex vertical align="start" gap={2}>
                    <Typography.Text>
                      {IMAGE_API_LABELS[item.imageApiProtocol]}
                    </Typography.Text>
                    <Tag>
                      {
                        OFFICIAL_IMAGE_TEMPLATE_LABELS[
                          item.parameterTemplate ?? "generic"
                        ]
                      }
                    </Tag>
                  </Flex>
                ),
              },
              {
                title: "1K / 2K / 4K",
                key: "price",
                width: 144,
                search: false,
                responsive: ["sm"],
                tooltip: "每次生成所需积分，按任务提交时的价格结算",
                render: (_, item) => `${priceLabel(item)} 积分`,
              },
              {
                title: "状态",
                key: "enabled",
                width: sm ? 90 : 72,
                search: false,
                render: (_, item) =>
                  item.archivedAt ? (
                    <Tag title={formatDateTime(item.archivedAt)}>已归档</Tag>
                  ) : !modelChannels(item).some(
                      (c) =>
                        c.enabled &&
                        !disabledProviders.has(c.providerRevisionId),
                    ) ? (
                    <Tag
                      title={
                        item.status === "active"
                          ? "请在编辑中开启渠道并检查服务商状态"
                          : "模型已停用"
                      }
                    >
                      渠道停用
                    </Tag>
                  ) : (
                    <Switch
                      aria-label={`启用 ${item.name}`}
                      checked={item.status === "active"}
                      checkedChildren={sm ? "启用" : undefined}
                      unCheckedChildren={sm ? "停用" : undefined}
                      loading={togglingId === item.id}
                      disabled={busy || loading}
                      onChange={(checked) => void toggleModel(item, checked)}
                    />
                  ),
              },
              {
                title: "操作",
                key: "action",
                valueType: "option",
                width: sm ? 146 : 58,
                fixed: "right",
                render: (_, item) => (
                  <Space
                    direction={sm ? "horizontal" : "vertical"}
                    size={sm ? 12 : 4}
                  >
                    {!item.archivedAt && (
                      <Button
                        type="link"
                        className="admin-table-action"
                        disabled={busy || !!loadError}
                        onClick={() => openEditModel(item)}
                      >
                        编辑
                      </Button>
                    )}
                    <Button
                      type="link"
                      className="admin-table-action"
                      disabled={busy}
                      onClick={() => {
                        setModelArchiveError(null);
                        setModelArchiveTarget(item);
                      }}
                    >
                      {item.archivedAt ? "恢复" : "归档"}
                    </Button>
                    <Button
                      type="link"
                      danger
                      className="admin-table-action"
                      disabled={busy || loading}
                      onClick={() =>
                        requestDeletion({
                          kind: "image",
                          expectedUpdatedAt: item.updatedAt,
                          id: item.id,
                          name: item.name,
                          providerName: item.providerName,
                          providerRevisionId: item.providerRevisionId,
                        })
                      }
                    >
                      删除
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        </>
      )}
      {tab === "providers" && (
        <OfficialProvidersPanel
          providers={providers}
          loading={loading}
          reload={load}
          loadFailed={!!loadError}
        />
      )}
      {tab === "credits" && (
        <ProCard
          title="新用户注册赠送"
          loading={loading}
          extra={
            <Button
              type="text"
              icon={<ReloadOutlined />}
              aria-label="刷新积分规则"
              onClick={() => void load()}
            />
          }
        >
          {settings && !loadError && (
            <Form layout="vertical" onFinish={() => void saveSignupBonus()}>
              <Form.Item
                label="赠送积分"
                extra={
                  settings.signupBonusEnabledAt
                    ? `启用时间 ${formatDateTime(settings.signupBonusEnabledAt)}`
                    : "当前未启用，已有账号不会补发。"
                }
              >
                <InputNumber
                  min={0}
                  max={1_000_000}
                  precision={0}
                  value={signupBonus}
                  onChange={(v) => setSignupBonus(v ?? 0)}
                  style={{ width: 220 }}
                />
              </Form.Item>
              <Button
                type="primary"
                htmlType="submit"
                disabled={loading || signupBonus === settings.signupBonus}
                loading={busy}
              >
                保存规则
              </Button>
            </Form>
          )}
        </ProCard>
      )}
      {tab === "codes" && (
        <ProTable<AdminRedemptionBatch>
          key="codes"
          rowKey="id"
          headerTitle="兑换码批次"
          options={tableOptions}
          search={false}
          loading={loading}
          pagination={pagination}
          dataSource={batches}
          toolBarRender={() => [
            <Button
              key="new"
              type="primary"
              icon={<PlusOutlined />}
              disabled={loading || busy || !!loadError}
              onClick={() => {
                setError(null);
                setNotice(null);
                setBatchOpen(true);
              }}
            >
              生成兑换码
            </Button>,
          ]}
          scroll={{ x: 850 }}
          columns={[
            { title: "每码积分", dataIndex: "creditAmount" },
            {
              title: "兑换进度",
              key: "progress",
              render: (_, item) => `${item.redeemedCount} / ${item.codeCount}`,
            },
            {
              title: "过期时间",
              dataIndex: "expiresAt",
              width: 192,
              render: (_, item) =>
                item.expiresAt ? formatDateTime(item.expiresAt) : "永不过期",
            },
            { title: "备注", dataIndex: "note", ellipsis: true },
            {
              title: "状态",
              dataIndex: "status",
              render: (_, item) => (
                <Tag color={item.status === "active" ? "green" : "default"}>
                  {item.status === "active" ? "有效" : "已作废"}
                </Tag>
              ),
            },
            {
              title: "操作",
              valueType: "option",
              key: "action",
              width: 134,
              fixed: "right",
              render: (_, item) => (
                <Popconfirm
                  title="确认作废本批次未兑换的兑换码？"
                  onConfirm={() =>
                    adminApi
                      .revokeRedemptionBatch(item.id)
                      .then((updated) =>
                        setBatches((items) =>
                          items.map((batch) =>
                            batch.id === updated.id ? updated : batch,
                          ),
                        ),
                      )
                      .catch((cause) => setError(message(cause)))
                  }
                >
                  <Button
                    type="link"
                    danger
                    disabled={
                      item.status !== "active" || loading || !!loadError
                    }
                    className="admin-table-action"
                  >
                    作废未兑换码
                  </Button>
                </Popconfirm>
              ),
            },
          ]}
        />
      )}
      <ModalForm<BatchDraft>
        title="生成兑换码"
        width={520}
        open={batchOpen}
        onOpenChange={(open) => {
          if (!busy) {
            setBatchOpen(open);
            setError(null);
          }
        }}
        modalProps={{ destroyOnHidden: true, maskClosable: false }}
        preserve={false}
        onFinish={createBatch}
        submitter={{ searchConfig: { submitText: "生成兑换码" } }}
      >
        <Feedback error={error} />
        <ProForm.Group>
          <ProFormDigit
            label="每码积分"
            name="creditAmount"
            initialValue={100}
            min={1}
            max={1_000_000}
            fieldProps={{ precision: 0 }}
            rules={[{ required: true }]}
          />
          <ProFormDigit
            label="数量"
            name="codeCount"
            initialValue={10}
            min={1}
            max={10_000}
            fieldProps={{ precision: 0 }}
            rules={[{ required: true }]}
          />
        </ProForm.Group>
        <Form.Item label="过期时间" name="expiresAt">
          <Input type="datetime-local" />
        </Form.Item>
        <ProFormText
          label="备注"
          name="note"
          extra="每码仅能使用一次，明文只在生成后展示，请及时下载。"
        />
      </ModalForm>

      {deleteTarget && (
        <Modal
          title={deleteTarget.kind === "provider" ? "删除服务商" : "删除模型"}
          open
          confirmLoading={busy}
          okText="确认删除"
          okButtonProps={{ danger: true }}
          cancelText="取消"
          onOk={() => void confirmDeletion()}
          onCancel={() => {
            if (!busy) setDeleteTarget(null);
          }}
        >
          {deleteTarget.kind === "provider" ? (
            <p>
              确认删除服务商「{deleteTarget.name}
              」？删除后无法恢复此配置，已提交的任务和历史记录会保留。
            </p>
          ) : (
            <>
              <p>
                确认删除「{deleteTarget.providerName}」下的模型「
                {deleteTarget.name}」？
              </p>
              <p>
                删除会解除该模型的所有渠道关联，无法通过归档恢复。若只需移除某个渠道，请返回编辑模型。已提交的任务和历史记录会保留。
              </p>
            </>
          )}
          <Feedback error={deleteError} />
        </Modal>
      )}
      <Modal
        title={modelArchiveTarget?.archivedAt ? "恢复官方模型" : "归档官方模型"}
        open={Boolean(modelArchiveTarget)}
        confirmLoading={busy}
        okText={modelArchiveTarget?.archivedAt ? "恢复" : "归档"}
        cancelText="取消"
        onOk={() => void confirmModelArchive()}
        onCancel={() => {
          if (!busy) setModelArchiveTarget(null);
        }}
      >
        <p>
          <strong>{modelArchiveTarget?.name}</strong>
          {modelArchiveTarget?.archivedAt
            ? "会恢复到常用列表并保持停用。手动启用后，用户才可再次选择。"
            : "将从常用列表移除并保留与服务商的关联，可在「已归档」中恢复。如需解除关联，请选择「删除」。"}
        </p>
        {modelArchiveError && (
          <Alert type="error" message={modelArchiveError} />
        )}
      </Modal>

      <DrawerForm
        title={editingModel ? "编辑官方模型" : "新建官方模型"}
        width={sm ? 640 : "100%"}
        open={modelOpen}
        onOpenChange={(open) => {
          if (busy) return;
          if (!open) {
            setError(null);
            setNotice(null);
          }
          setModelOpen(open);
        }}
        drawerProps={{ maskClosable: false, destroyOnHidden: true }}
        onFinish={createModel}
        submitter={{
          searchConfig: { submitText: editingModel ? "保存修改" : "创建模型" },
          submitButtonProps: { disabled: busy },
        }}
      >
        <Feedback error={error} success={notice} />
        <Form.Item label="公开名称" required>
          <Input
            aria-label="公开名称"
            maxLength={120}
            value={modelDraft.publicName}
            onChange={(event) =>
              setModelDraft((draft) => ({
                ...draft,
                publicName: event.target.value,
              }))
            }
          />
        </Form.Item>
        <OfficialChannelEditor
          channels={modelDraft.channels}
          providers={providers}
          onChange={(channels, name) =>
            setModelDraft((draft) => ({
              ...draft,
              channels,
              publicName: draft.publicName || name || "",
            }))
          }
        />
        <Form.Item label="能力">
          <Space wrap>
            <Checkbox
              checked={modelDraft.generate}
              onChange={(event) =>
                setModelDraft((draft) => ({
                  ...draft,
                  generate: event.target.checked,
                }))
              }
            >
              文生图
            </Checkbox>
            <Checkbox
              checked={modelDraft.edit}
              onChange={(event) =>
                setModelDraft((draft) => ({
                  ...draft,
                  edit: event.target.checked,
                }))
              }
            >
              图片编辑
            </Checkbox>
            <Checkbox
              checked={modelDraft.references}
              onChange={(event) =>
                setModelDraft((draft) => ({
                  ...draft,
                  references: event.target.checked,
                }))
              }
            >
              多参考图
            </Checkbox>
          </Space>
        </Form.Item>
        <Divider orientation="left" plain>
          计费价格（留空不开放，提交任务时锁定）
        </Divider>
        <Space wrap>
          <Form.Item label="1K 积分">
            <InputNumber
              min={1}
              placeholder="未开放"
              max={1000000}
              value={modelDraft.price1K}
              onChange={(value) =>
                setModelDraft((draft) => ({ ...draft, price1K: value }))
              }
            />
          </Form.Item>
          <Form.Item label="2K 积分">
            <InputNumber
              min={1}
              placeholder="未开放"
              max={1000000}
              value={modelDraft.price2K}
              onChange={(value) =>
                setModelDraft((draft) => ({ ...draft, price2K: value }))
              }
            />
          </Form.Item>
          <Form.Item label="4K 积分">
            <InputNumber
              min={1}
              placeholder="未开放"
              max={1000000}
              value={modelDraft.price4K}
              onChange={(value) =>
                setModelDraft((draft) => ({ ...draft, price4K: value }))
              }
            />
          </Form.Item>
        </Space>
      </DrawerForm>

      <Modal
        title="兑换码明文"
        open={Boolean(codes)}
        okText="关闭"
        cancelButtonProps={{ style: { display: "none" } }}
        onOk={() => setCodes(null)}
        onCancel={() => setCodes(null)}
        footer={(_, { OkBtn }) => (
          <Space>
            <Button icon={<Download size={16} />} onClick={downloadCodes}>
              下载 TXT
            </Button>
            <OkBtn />
          </Space>
        )}
      >
        <Input.TextArea
          value={codes?.join("\n") ?? ""}
          readOnly
          autoSize={{ minRows: 8, maxRows: 16 }}
        />
      </Modal>
    </PageContainer>
  );
}
