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
  ProFormSelect,
  ProFormText,
  ProTable,
  type ProFormInstance,
} from "@ant-design/pro-components";
import { matchesModel, type ModelFilters } from "./officialModelFilters";
import { useCan } from "@refinedev/core";
import type {
  AdminCreditSettings,
  AdminOfficialModel,
  AdminOfficialProviderSummary,
  AdminRedemptionBatch,
  AdminCreateOfficialProviderRequest,
  OfficialImageParameterTemplateSetting,
} from "@ai-canvas-cloud/contracts";
import {
  OFFICIAL_IMAGE_TEMPLATE_LABELS,
  resolveOfficialImageParameterTemplate,
} from "@ai-canvas-cloud/contracts";
import {
  Button,
  Checkbox,
  Alert,
  AutoComplete,
  Divider,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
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

type ModelDraft = {
  providerRevisionId: string;
  publicName: string;
  upstreamModelId: string;
  parameterTemplate: OfficialImageParameterTemplateSetting;
  generate: boolean;
  edit: boolean;
  references: boolean;
  price1K: number;
  price2K: number;
  price4K: number;
};

function emptyModelDraft(providerRevisionId = ""): ModelDraft {
  return {
    providerRevisionId,
    publicName: "",
    upstreamModelId: "",
    parameterTemplate: "auto",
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
  const [filters, setFilters] = useState<ModelFilters>({});
  const redirect =
    view === "official-generation" && officialTabRedirect(params.get("tab"));
  if (redirect) return <Navigate to={redirect} replace />;
  return (
    <GenerationPage
      key={view}
      view={view}
      filters={filters}
      setFilters={setFilters}
    />
  );
}

function GenerationPage({
  view,
  filters,
  setFilters,
}: {
  view: GenerationView;
  filters: ModelFilters;
  setFilters: (values: ModelFilters) => void;
}) {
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
  const [modelOptions, setModelOptions] = useState<
    { id: string; name: string | null }[]
  >([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [providerOpen, setProviderOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [modelDraft, setModelDraft] = useState<ModelDraft>(emptyModelDraft());
  const [editingModel, setEditingModel] = useState<AdminOfficialModel | null>(
    null,
  );
  const searchRef = useRef<ProFormInstance>(undefined);
  const visibleModels = models.filter((item) => matchesModel(item, filters));
  const [signupBonus, setSignupBonus] = useState(0);
  const requestId = useRef(0);
  const catalogRequest = useRef(0);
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

  async function createProvider(values: AdminCreateOfficialProviderRequest) {
    const displayName = values.displayName.trim();
    const baseUrl = values.baseUrl.trim();
    const apiKey = values.apiKey.trim();
    setBusy(true);
    setError(null);
    try {
      const created = await adminApi.createOfficialProvider({
        displayName,
        protocol: values.protocol,
        baseUrl,
        apiKey,
      });
      setProviderOpen(false);
      setProviders((items) => [created, ...items]);
      setNotice("服务商已创建，密钥不会再次展示");
      return true;
    } catch (cause) {
      setError(message(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function createModel() {
    const publicName = modelDraft.publicName.trim();
    const upstreamModelId = modelDraft.upstreamModelId.trim();
    if (!modelDraft.providerRevisionId || !publicName || !upstreamModelId) {
      setError("请先选择服务商，并填写公开名称和上游模型 ID");
      return;
    }
    if (
      models.some(
        (item) =>
          item.id !== editingModel?.id &&
          item.providerRevisionId === modelDraft.providerRevisionId &&
          item.upstreamModelId.trim().toLowerCase() ===
            upstreamModelId.toLowerCase(),
      )
    ) {
      setError("该服务商已添加过这个上游模型 ID");
      return;
    }
    if (!modelDraft.generate && !modelDraft.edit) {
      setError("请至少勾选文生图或图片编辑中的一项");
      return;
    }
    if (
      ![modelDraft.price1K, modelDraft.price2K, modelDraft.price4K].every(
        (price) => Number.isInteger(price) && price >= 1,
      )
    ) {
      setError("1K、2K、4K 价格必须是大于 0 的整数");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const input = {
        providerRevisionId: modelDraft.providerRevisionId,
        publicName,
        upstreamModelId,
        parameterTemplate: modelDraft.parameterTemplate,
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
        ? await adminApi.updateOfficialModel(editingModel.id, input)
        : await adminApi.createOfficialModel(input);
      setModels((items) =>
        editingModel
          ? items.map((item) => (item.id === saved.id ? saved : item))
          : [saved, ...items],
      );
      catalogRequest.current++;
      setModelsLoading(false);
      setModelOpen(false);
      setEditingModel(null);
      setModelOptions([]);
      setModelDraft(emptyModelDraft());
      setNotice(editingModel ? "官方模型已更新" : "官方模型已创建");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function discoverProviderModels() {
    if (!modelDraft.providerRevisionId) return;
    const id = ++catalogRequest.current;
    setModelsLoading(true);
    setError(null);
    try {
      const result = await adminApi.officialProviderModels(
        modelDraft.providerRevisionId,
      );
      if (catalogRequest.current !== id) return;
      setModelOptions(
        [...new Map(result.items.map((item) => [item.id, item])).values()].sort(
          (left, right) => left.id.localeCompare(right.id),
        ),
      );
      if (result.items.length === 0)
        setNotice("服务商未返回可用模型，请手动填写模型 ID");
      else setNotice(`已获取 ${result.items.length} 个模型`);
    } catch (cause) {
      if (catalogRequest.current === id) setError(message(cause));
    } finally {
      if (catalogRequest.current === id) setModelsLoading(false);
    }
  }

  function openNewModel() {
    setEditingModel(null);
    setModelOptions([]);
    setModelDraft(emptyModelDraft(providers[0]?.id ?? ""));
    setError(null);
    setNotice(null);
    setModelOpen(true);
  }

  function openEditModel(item: AdminOfficialModel) {
    setEditingModel(item);
    setModelOptions([{ id: item.upstreamModelId, name: item.upstreamModelId }]);
    setModelDraft({
      providerRevisionId: item.providerRevisionId,
      publicName: item.name,
      upstreamModelId: item.upstreamModelId,
      parameterTemplate: item.parameterTemplateSetting ?? "auto",
      generate: item.capabilities.generate,
      edit: item.capabilities.edit,
      references: item.capabilities.references,
      price1K: item.prices["1K"] ?? 1,
      price2K: item.prices["2K"] ?? 1,
      price4K: item.prices["4K"] ?? 1,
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
        providerRevisionId: model.providerRevisionId,
        publicName: model.name,
        upstreamModelId: model.upstreamModelId,
        parameterTemplate: model.parameterTemplateSetting ?? "auto",
        capabilities: model.capabilities,
        prices: model.prices,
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
  const providerOptions = providers.map((item) => ({
    value: item.id,
    label: item.displayName,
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
      {!providerOpen && !modelOpen && !batchOpen && (
        <Feedback error={error} success={notice} />
      )}
      {tab === "models" && (
        <>
          {!providers.length && !loading && !loadError && (
            <Alert
              className="page-feedback"
              type="info"
              showIcon
              message="添加第一个模型前，请先配置服务商。"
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
                disabled={!providers.length || busy || loading || !!loadError}
                onClick={openNewModel}
              >
                新建模型
              </Button>,
            ]}
            formRef={searchRef}
            search={{
              labelWidth: "auto",
              span: lg ? 6 : sm ? 12 : 24,
              searchGutter: sm ? [20, 16] : [16, 12],
            }}
            onSubmit={setFilters}
            onReset={() => setFilters({})}
            loading={loading}
            options={tableOptions}
            pagination={pagination}
            dataSource={visibleModels}
            tableLayout="fixed"
            scroll={lg ? { x: 752 } : undefined}
            size={md ? "middle" : "small"}
            locale={{ emptyText: "暂无符合条件的模型" }}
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
                initialValue: "all",
                fieldProps: { allowClear: false },
                valueEnum: {
                  all: "全部状态",
                  active: "已启用",
                  disabled: "已停用",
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
                        {item.providerName} ·{" "}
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
                width: 100,
                ellipsis: true,
                search: false,
                responsive: ["lg"],
              },
              {
                title: "参数模板",
                dataIndex: "parameterTemplate",
                width: 164,
                search: false,
                responsive: ["lg"],
                render: (_, item) => (
                  <Tag>
                    {
                      OFFICIAL_IMAGE_TEMPLATE_LABELS[
                        item.parameterTemplate ?? "generic"
                      ]
                    }
                  </Tag>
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
                render: (_, item) => (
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
                width: 64,
                fixed: "right",
                render: (_, item) => (
                  <Button
                    type="link"
                    className="admin-table-action"
                    disabled={busy || !!loadError}
                    onClick={() => openEditModel(item)}
                  >
                    编辑
                  </Button>
                ),
              },
            ]}
          />
        </>
      )}
      {tab === "providers" && (
        <ProTable<AdminOfficialProviderSummary>
          key="providers"
          rowKey="id"
          headerTitle="服务商列表"
          tooltip="每次新建都会保存独立的服务商版本，密钥加密保存。"
          search={false}
          loading={loading}
          dataSource={providers}
          pagination={pagination}
          options={tableOptions}
          toolBarRender={() => [
            <Button
              key="add"
              type="primary"
              icon={<PlusOutlined />}
              disabled={loading || busy || !!loadError}
              onClick={() => {
                setError(null);
                setNotice(null);
                setProviderOpen(true);
              }}
            >
              新建服务商
            </Button>,
          ]}
          scroll={md ? { x: 760 } : undefined}
          columns={[
            {
              title: "服务商名称",
              dataIndex: "displayName",
              render: (_, item) => (
                <Flex vertical className="admin-record">
                  <Typography.Text strong>{item.displayName}</Typography.Text>
                  {!md && (
                    <>
                      <Typography.Text type="secondary">
                        {item.protocol}
                      </Typography.Text>
                      <Typography.Text
                        type="secondary"
                        ellipsis={{ tooltip: item.baseUrl }}
                      >
                        {item.baseUrl}
                      </Typography.Text>
                      <Typography.Text type="secondary">
                        {formatDateTime(item.createdAt)}
                      </Typography.Text>
                    </>
                  )}
                </Flex>
              ),
            },
            {
              title: "协议",
              dataIndex: "protocol",
              width: 168,
              responsive: ["md"],
            },
            {
              title: "服务地址",
              dataIndex: "baseUrl",
              ellipsis: true,
              responsive: ["md"],
            },
            {
              title: "创建时间",
              dataIndex: "createdAt",
              width: 182,
              responsive: ["md"],
              render: (_, item) => formatDateTime(item.createdAt),
            },
            {
              title: "操作",
              key: "actions",
              valueType: "option",
              width: 105,
              fixed: "right",
              render: (_, item) => (
                <Button
                  type="link"
                  className="admin-table-action"
                  onClick={() => {
                    setError(null);
                    setNotice(null);
                    void adminApi
                      .testOfficialProvider(item.id)
                      .then(() => setNotice("服务地址与网络边界检查通过"))
                      .catch((cause) => setError(message(cause)));
                  }}
                >
                  连接测试
                </Button>
              ),
            },
          ]}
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
      <ModalForm<AdminCreateOfficialProviderRequest>
        title="新建服务商"
        width={520}
        open={providerOpen}
        onOpenChange={(open) => {
          if (!busy) {
            setProviderOpen(open);
            setError(null);
          }
        }}
        modalProps={{ destroyOnHidden: true, maskClosable: false }}
        preserve={false}
        autoComplete="off"
        onFinish={createProvider}
        submitter={{ searchConfig: { submitText: "创建服务商" } }}
      >
        <Feedback error={error} />
        <ProFormText
          name="displayName"
          label="显示名称"
          rules={[{ required: true, whitespace: true }]}
        />
        <ProFormSelect
          name="protocol"
          label="协议"
          initialValue="openai-compatible"
          options={[
            { value: "openai-compatible", label: "OpenAI Compatible" },
            { value: "dashscope", label: "DashScope" },
          ]}
          rules={[{ required: true }]}
        />
        <ProFormText
          name="baseUrl"
          label="HTTPS 服务地址"
          placeholder="https://"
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
          fieldProps={{ autoComplete: "new-password" }}
          rules={[{ required: true, whitespace: true }]}
          extra="密钥加密保存，创建后无法再次查看。"
        />
      </ModalForm>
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

      <DrawerForm
        title={editingModel ? "编辑官方模型" : "新建官方模型"}
        width={sm ? 560 : "100%"}
        open={modelOpen}
        onOpenChange={(open) => {
          if (busy) return;
          if (!open) {
            catalogRequest.current++;
            setModelsLoading(false);
            setError(null);
            setNotice(null);
          }
          setModelOpen(open);
        }}
        drawerProps={{ maskClosable: false, destroyOnHidden: true }}
        onFinish={createModel}
        submitter={{
          searchConfig: { submitText: editingModel ? "保存修改" : "创建模型" },
          submitButtonProps: { disabled: modelsLoading },
        }}
      >
        <Feedback error={error} success={notice} />
        <Form.Item label="服务商" required>
          <Select
            value={modelDraft.providerRevisionId}
            options={providerOptions}
            onChange={(providerRevisionId) => {
              catalogRequest.current++;
              setModelsLoading(false);
              setNotice(null);
              setModelOptions([]);
              setModelDraft((draft) => ({
                ...draft,
                providerRevisionId,
                upstreamModelId: "",
                publicName: "",
                parameterTemplate: "auto",
              }));
            }}
          />
        </Form.Item>
        <Form.Item label="公开名称" required>
          <Input
            value={modelDraft.publicName}
            onChange={(event) =>
              setModelDraft((draft) => ({
                ...draft,
                publicName: event.target.value,
              }))
            }
          />
        </Form.Item>
        <Form.Item
          label="上游模型 ID"
          required
          extra="向服务商请求时使用此 ID，可获取目录或手动填写。"
        >
          <Space.Compact style={{ width: "100%" }}>
            <AutoComplete
              showSearch
              value={modelDraft.upstreamModelId || undefined}
              placeholder="选择或输入模型 ID"
              options={modelOptions.map((item) => ({
                value: item.id,
                label: item.name ? `${item.name} (${item.id})` : item.id,
              }))}
              onChange={(upstreamModelId) => {
                const option = modelOptions.find(
                  (item) => item.id === upstreamModelId,
                );
                setModelDraft((draft) => ({
                  ...draft,
                  upstreamModelId,
                  publicName:
                    draft.publicName || option?.name || upstreamModelId,
                }));
              }}
              onSearch={(upstreamModelId) =>
                setModelDraft((draft) => ({ ...draft, upstreamModelId }))
              }
              style={{ flex: 1 }}
            />
            <Button
              loading={modelsLoading}
              onClick={() => void discoverProviderModels()}
              disabled={!modelDraft.providerRevisionId}
            >
              获取模型
            </Button>
          </Space.Compact>
        </Form.Item>
        <Form.Item
          label="参数模板"
          extra={
            modelDraft.parameterTemplate === "auto"
              ? `当前识别：${OFFICIAL_IMAGE_TEMPLATE_LABELS[resolveOfficialImageParameterTemplate("auto", modelDraft.upstreamModelId)]}，可手动切换`
              : modelDraft.parameterTemplate === "gpt-image"
                ? "显示画质与背景，并用于生成请求"
                : modelDraft.parameterTemplate === "nano-banana"
                  ? "使用 Nano Banana 的比例、清晰度和参考图参数，适用于兼容图片接口"
                  : "使用通用比例和清晰度参数"
          }
        >
          <Select<OfficialImageParameterTemplateSetting>
            value={modelDraft.parameterTemplate}
            options={(
              Object.keys(
                OFFICIAL_IMAGE_TEMPLATE_LABELS,
              ) as OfficialImageParameterTemplateSetting[]
            ).map((value) => ({
              value,
              label: OFFICIAL_IMAGE_TEMPLATE_LABELS[value],
            }))}
            onChange={(parameterTemplate) =>
              setModelDraft((draft) => ({ ...draft, parameterTemplate }))
            }
          />
        </Form.Item>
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
          计费价格（提交任务时锁定）
        </Divider>
        <Space wrap>
          <Form.Item label="1K 积分">
            <InputNumber
              min={1}
              value={modelDraft.price1K}
              onChange={(value) =>
                setModelDraft((draft) => ({ ...draft, price1K: value ?? 1 }))
              }
            />
          </Form.Item>
          <Form.Item label="2K 积分">
            <InputNumber
              min={1}
              value={modelDraft.price2K}
              onChange={(value) =>
                setModelDraft((draft) => ({ ...draft, price2K: value ?? 1 }))
              }
            />
          </Form.Item>
          <Form.Item label="4K 积分">
            <InputNumber
              min={1}
              value={modelDraft.price4K}
              onChange={(value) =>
                setModelDraft((draft) => ({ ...draft, price4K: value ?? 1 }))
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
