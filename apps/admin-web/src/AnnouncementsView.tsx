import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCan } from "@refinedev/core";
import type {
  AdminAnnouncement,
  AnnouncementCategory,
  SaveAnnouncementDraftRequest,
} from "@ai-canvas-cloud/contracts";
import {
  DrawerForm,
  PageContainer,
  ProTable,
  type ProColumns,
} from "@ant-design/pro-components";
import { PlusOutlined } from "@ant-design/icons";
import {
  Button,
  Flex,
  Form,
  Grid,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
  Typography,
} from "antd";
import { adminApi, AdminApiError } from "./api";
import { AccessDenied, Feedback, ViewSkeleton } from "./components";
import { adminBreadcrumb } from "./adminBreadcrumb";
import {
  filterAnnouncements,
  type AnnouncementFilters,
} from "./announcementModel";
import { formatDateTime } from "./uiModel";

const CATEGORY_LABELS: Record<AnnouncementCategory, string> = {
  notice: "平台通知",
  product_update: "产品更新",
  maintenance: "维护提醒",
};
const STATUS_LABELS: Record<AdminAnnouncement["status"], string> = {
  draft: "草稿",
  published: "已发布",
  archived: "已下线",
};
const EMPTY_DRAFT: SaveAnnouncementDraftRequest = {
  category: "notice",
  title: "",
  content: "",
};

function statusTag(status: AdminAnnouncement["status"]) {
  return (
    <Tag
      color={
        status === "published"
          ? "success"
          : status === "draft"
            ? "warning"
            : "default"
      }
    >
      {STATUS_LABELS[status]}
    </Tag>
  );
}
function errorMessage(error: unknown) {
  return error instanceof AdminApiError ? error.message : "站内通知请求未完成";
}

export function AnnouncementsView() {
  const { data: access, isLoading: accessLoading } = useCan({
    resource: "announcements",
    action: "announcement.write",
  });
  const { sm, md, lg } = Grid.useBreakpoint();
  const [items, setItems] = useState<AdminAnnouncement[]>([]);
  const [filters, setFilters] = useState<AnnouncementFilters>({});
  const [editor, setEditor] = useState<{
    id?: string;
    draft: SaveAnnouncementDraftRequest;
  } | null>(null);
  const [preview, setPreview] = useState<SaveAnnouncementDraftRequest | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const requestId = useRef(0);
  const filtered = useMemo(
    () => filterAnnouncements(items, filters),
    [items, filters],
  );

  const load = useCallback(async () => {
    if (!access?.can) return;
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const response = await adminApi.announcements();
      if (id === requestId.current) setItems(response.items);
    } catch (cause) {
      if (id === requestId.current) setError(errorMessage(cause));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [access?.can]);
  useEffect(() => {
    void load();
  }, [load]);

  function edit(item?: AdminAnnouncement) {
    if (item && item.status !== "draft") return;
    setEditor({
      id: item?.id,
      draft: item
        ? { title: item.title, content: item.content, category: item.category }
        : EMPTY_DRAFT,
    });
    setError(null);
    setSuccess(null);
  }

  async function update(
    save: () => Promise<{ announcement: AdminAnnouncement }>,
    message: string,
  ) {
    if (saving) return false;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const { announcement } = await save();
      requestId.current++;
      setLoading(false);
      setItems((current) => [
        announcement,
        ...current.filter((entry) => entry.id !== announcement.id),
      ]);
      setSuccess(message);
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveDraft() {
    if (!editor) return false;
    const { id, draft } = editor;
    if (!draft.title.trim() || !draft.content.trim()) {
      setError("请填写通知标题和正文");
      return false;
    }
    return update(
      () =>
        id
          ? adminApi.updateAnnouncementDraft(id, draft)
          : adminApi.createAnnouncementDraft(draft),
      "草稿已保存，可在通知列表中预览和发布",
    );
  }

  if (accessLoading) return <ViewSkeleton />;
  if (!access?.can) return <AccessDenied message="当前角色不能管理站内通知" />;
  const columns: ProColumns<AdminAnnouncement>[] = [
    {
      title: "关键词",
      dataIndex: "keyword",
      hideInTable: true,
      fieldProps: { placeholder: "标题或正文", allowClear: true },
    },
    {
      title: "通知标题",
      key: "title",
      search: false,
      render: (_, item) => (
        <Flex vertical gap={4} className="admin-record">
          <Typography.Link
            onClick={() => setPreview(item)}
            ellipsis
            title={item.title}
          >
            {item.title}
          </Typography.Link>
          <Typography.Text type="secondary" ellipsis>
            {item.content}
          </Typography.Text>
          {!md && (
            <Space size={4}>
              {!sm && statusTag(item.status)}
              {CATEGORY_LABELS[item.category]}
            </Space>
          )}
          {!lg && (
            <Typography.Text type="secondary">
              {formatDateTime(item.publishedAt ?? item.updatedAt)}
            </Typography.Text>
          )}
        </Flex>
      ),
    },
    {
      title: "通知类型",
      dataIndex: "category",
      valueType: "select",
      valueEnum: CATEGORY_LABELS,
      fieldProps: { placeholder: "全部类型" },
      responsive: ["md"],
      width: 116,
    },
    {
      title: "状态",
      dataIndex: "status",
      valueType: "select",
      valueEnum: STATUS_LABELS,
      fieldProps: { placeholder: "全部状态" },
      responsive: ["sm"],
      width: 98,
      render: (_, item) => statusTag(item.status),
    },
    {
      title: "发布时间",
      key: "publishedAt",
      search: false,
      responsive: ["lg"],
      width: 184,
      render: (_, item) =>
        item.publishedAt ? (
          formatDateTime(item.publishedAt)
        ) : (
          <Typography.Text type="secondary">未发布</Typography.Text>
        ),
    },
    {
      title: "操作",
      key: "actions",
      search: false,
      width: sm ? 160 : 89,
      render: (_, item) => (
        <Space wrap size={sm ? 12 : 6}>
          <Button
            type="link"
            className="admin-table-action"
            onClick={() => setPreview(item)}
          >
            预览
          </Button>
          {item.status === "draft" && (
            <>
              <Button
                type="link"
                className="admin-table-action"
                disabled={saving || loading}
                onClick={() => edit(item)}
              >
                编辑
              </Button>
              <Popconfirm
                title="确认发布通知？"
                description="发布后全部登录用户可见，正文将无法修改。"
                okText="立即发布"
                cancelText="取消"
                onConfirm={() =>
                  update(
                    () => adminApi.publishAnnouncement(item.id),
                    "通知已发布到全部登录用户的时间线",
                  )
                }
              >
                <Button
                  type="link"
                  className="admin-table-action"
                  disabled={saving || loading}
                >
                  发布
                </Button>
              </Popconfirm>
            </>
          )}
          {item.status === "published" && (
            <Popconfirm
              title="确认下线这条通知？"
              description="下线后用户时间线将不再显示。"
              okText="确认下线"
              cancelText="取消"
              onConfirm={() =>
                update(
                  () => adminApi.archiveAnnouncement(item.id),
                  "通知已从用户时间线下线",
                )
              }
            >
              <Button
                danger
                type="link"
                className="admin-table-action"
                disabled={saving || loading}
              >
                下线
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];
  return (
    <PageContainer
      title="站内通知"
      breadcrumb={{ items: adminBreadcrumb("announcements") }}
    >
      {!editor && <Feedback error={error} success={success} />}
      <ProTable<AdminAnnouncement, AnnouncementFilters>
        rowKey="id"
        columns={columns}
        headerTitle="通知列表"
        dataSource={filtered}
        loading={loading}
        search={{
          labelWidth: "auto",
          span: lg ? 6 : sm ? 12 : 24,
          searchGutter: sm ? [20, 16] : [16, 12],
        }}
        onSubmit={setFilters}
        onReset={() => setFilters({})}
        options={{
          reload: () => void load(),
          fullScreen: !!sm,
          density: !!sm,
          setting: !!sm,
        }}
        toolBarRender={() => [
          <Button
            key="add"
            type="primary"
            icon={<PlusOutlined />}
            disabled={saving || loading}
            onClick={() => edit()}
          >
            新建通知
          </Button>,
        ]}
        pagination={{ defaultPageSize: 10, showSizeChanger: !!sm, simple: !sm }}
        size={md ? "middle" : "small"}
        tableLayout="fixed"
        locale={{
          emptyText: items.length ? "没有符合条件的通知" : "暂无站内通知",
        }}
      />
      <DrawerForm
        autoFocusFirstInput={false}
        title={editor?.id ? "编辑草稿" : "新建通知"}
        width={sm ? 560 : "100%"}
        open={!!editor}
        drawerProps={{ maskClosable: false, destroyOnHidden: true }}
        onOpenChange={(open) => {
          if (!open && !saving) {
            setEditor(null);
            setError(null);
          }
        }}
        onFinish={saveDraft}
        submitter={{ searchConfig: { submitText: "保存草稿" } }}
      >
        {editor && (
          <>
            <Feedback error={error} />
            <Form.Item label="通知类型" required>
              <Select
                aria-label="通知类型"
                disabled={saving}
                value={editor.draft.category}
                options={Object.entries(CATEGORY_LABELS).map(
                  ([value, label]) => ({ value, label }),
                )}
                onChange={(category) =>
                  setEditor({ ...editor, draft: { ...editor.draft, category } })
                }
              />
            </Form.Item>
            <Form.Item label="标题" required>
              <Input
                aria-label="标题"
                autoFocus
                disabled={saving}
                value={editor.draft.title}
                maxLength={120}
                showCount
                placeholder="例如：图像模型列表更新"
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    draft: { ...editor.draft, title: event.target.value },
                  })
                }
              />
            </Form.Item>
            <Form.Item label="正文" required>
              <Input.TextArea
                aria-label="正文"
                disabled={saving}
                value={editor.draft.content}
                maxLength={4000}
                showCount
                autoSize={{ minRows: 8, maxRows: 16 }}
                placeholder="说明变更内容、影响范围和需要关注的事项"
                onChange={(event) =>
                  setEditor({
                    ...editor,
                    draft: { ...editor.draft, content: event.target.value },
                  })
                }
              />
            </Form.Item>
            <Flex align="center" wrap gap={12}>
              <Button onClick={() => setPreview(editor.draft)}>预览通知</Button>
              <Typography.Text type="secondary">
                保存草稿后，在列表中确认发布。
              </Typography.Text>
            </Flex>
          </>
        )}
      </DrawerForm>
      <Modal
        title="通知预览"
        open={!!preview}
        footer={null}
        onCancel={() => setPreview(null)}
      >
        {preview && (
          <article className="admin-record">
            <Tag color="blue">{CATEGORY_LABELS[preview.category]}</Tag>
            <Typography.Title level={4}>
              {preview.title || "未填写标题"}
            </Typography.Title>
            <Typography.Paragraph style={{ whiteSpace: "pre-wrap" }}>
              {preview.content || "未填写正文"}
            </Typography.Paragraph>
          </article>
        )}
      </Modal>
    </PageContainer>
  );
}
