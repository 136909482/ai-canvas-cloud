import { useCallback, useEffect, useRef, useState } from "react";
import { useCan } from "@refinedev/core";
import type {
  AdminAuditEvent,
  AdminAuditEventsResponse,
} from "@ai-canvas-cloud/contracts";
import {
  PageContainer,
  ProTable,
  type ProColumns,
} from "@ant-design/pro-components";
import {
  Button,
  Descriptions,
  Drawer,
  Flex,
  Grid,
  Space,
  Tag,
  Typography,
} from "antd";
import { adminApi } from "./api";
import { AccessDenied, Feedback, ViewSkeleton } from "./components";
import { adminBreadcrumb } from "./adminBreadcrumb";
import { formatDateTime, ROLE_LABELS } from "./uiModel";

type AuditFilters = { action?: string; result?: AdminAuditEvent["result"] };
const PAGE_SIZE = 50;
const RESULTS = { success: "成功", failure: "失败" };
function auditResult(record: AdminAuditEvent) {
  return (
    <Tag color={record.result === "success" ? "success" : "error"}>
      {RESULTS[record.result]}
    </Tag>
  );
}
function roleName(record: AdminAuditEvent) {
  return record.adminRole ? ROLE_LABELS[record.adminRole] : "系统";
}

export function AuditView() {
  const { data: access, isLoading: accessLoading } = useCan({
    resource: "audit-events",
    action: "audit.read",
  });
  const { sm, md, lg, xl } = Grid.useBreakpoint();
  const [filters, setFilters] = useState<AuditFilters>({});
  const [cursors, setCursors] = useState<string[]>([]);
  const [page, setPage] = useState<AdminAuditEventsResponse>({
    items: [],
    nextCursor: null,
  });
  const [detail, setDetail] = useState<AdminAuditEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const load = useCallback(async () => {
    if (!access?.can) return;
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const data = await adminApi.auditEvents({
        cursor: cursors.at(-1),
        limit: PAGE_SIZE,
        action: filters.action?.trim() || undefined,
        result: filters.result,
      });
      if (id === request.current) setPage(data);
    } catch {
      if (id !== request.current) return;
      setPage({ items: [], nextCursor: null });
      setError("审计事件加载失败，请检查筛选条件后刷新。");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [access?.can, cursors, filters]);
  useEffect(() => {
    void load();
  }, [load]);
  function filter(values: AuditFilters) {
    setCursors([]);
    setFilters(values);
  }
  const columns: ProColumns<AdminAuditEvent>[] = [
    {
      title: "时间",
      key: "time",
      width: 182,
      responsive: ["lg"],
      search: false,
      render: (_, item) => formatDateTime(item.createdAt),
    },
    {
      title: "操作名称",
      dataIndex: "action",
      fieldProps: {
        maxLength: 96,
        placeholder: "输入完整动作名",
        allowClear: true,
      },
      render: (_, item) => (
        <Flex vertical gap={4} className="admin-record">
          <Typography.Text code>{item.action}</Typography.Text>
          {!lg && (
            <Typography.Text type="secondary">
              {formatDateTime(item.createdAt)}
            </Typography.Text>
          )}
          {!md && (
            <Typography.Text type="secondary">
              {roleName(item)} · {item.targetType ?? "无目标"}
            </Typography.Text>
          )}
        </Flex>
      ),
    },
    {
      title: "执行角色",
      key: "role",
      responsive: ["md"],
      width: 114,
      search: false,
      render: (_, item) => roleName(item),
    },
    {
      title: "操作目标",
      dataIndex: "targetType",
      responsive: ["md"],
      width: 134,
      search: false,
      ellipsis: true,
    },
    {
      title: "结果",
      dataIndex: "result",
      width: sm ? 92 : 68,
      valueType: "select",
      valueEnum: RESULTS,
      fieldProps: { placeholder: "全部结果" },
      render: (_, item) => auditResult(item),
    },
    {
      title: "请求 ID",
      key: "requestId",
      search: false,
      width: 190,
      responsive: ["xl"],
      render: (_, item) => (
        <Typography.Text
          copyable
          ellipsis={{ tooltip: item.requestId }}
          style={{ maxWidth: "100%" }}
        >
          {item.requestId}
        </Typography.Text>
      ),
    },
    {
      title: "操作",
      key: "detail",
      width: sm ? 78 : 56,
      search: false,
      render: (_, item) => (
        <Button
          type="link"
          className="admin-table-action"
          onClick={() => setDetail(item)}
        >
          详情
        </Button>
      ),
    },
  ];
  if (accessLoading) return <ViewSkeleton />;
  if (!access?.can) return <AccessDenied message="当前角色无权读取审计事件" />;
  const next = page.nextCursor;
  return (
    <PageContainer
      title="管理审计"
      breadcrumb={{ items: adminBreadcrumb("audit") }}
    >
      <Feedback error={error} />
      <ProTable<AdminAuditEvent, AuditFilters>
        rowKey="id"
        headerTitle="操作记录"
        columns={columns}
        dataSource={page.items}
        loading={loading}
        search={{
          labelWidth: "auto",
          span: lg ? 8 : sm ? 12 : 24,
          searchGutter: sm ? [20, 16] : [16, 12],
        }}
        onSubmit={filter}
        onReset={() => filter({})}
        options={{
          reload: () => void load(),
          fullScreen: !!sm,
          density: !!sm,
          setting: !!sm,
        }}
        pagination={false}
        tableLayout="fixed"
        size={md ? "middle" : "small"}
        scroll={xl ? { x: 1020 } : lg ? { x: 835 } : undefined}
        locale={{ emptyText: "没有符合条件的审计事件" }}
        footer={() => (
          <Flex justify="space-between" align="center" wrap gap={8}>
            <Typography.Text type="secondary">
              第 {cursors.length + 1} 页 · 本页 {page.items.length} 条
            </Typography.Text>
            <Space>
              <Button
                disabled={loading || !cursors.length}
                onClick={() => setCursors(cursors.slice(0, -1))}
              >
                上一页
              </Button>
              <Button
                disabled={loading || !next}
                onClick={() => {
                  if (next) setCursors([...cursors, next]);
                }}
              >
                下一页
              </Button>
            </Space>
          </Flex>
        )}
      />
      <Drawer
        title="审计事件详情"
        open={!!detail}
        width={sm ? 520 : "100%"}
        onClose={() => setDetail(null)}
      >
        {detail && (
          <Descriptions column={1} className="admin-record" size="middle">
            <Descriptions.Item label="执行结果">
              {auditResult(detail)}
            </Descriptions.Item>
            <Descriptions.Item label="时间">
              {formatDateTime(detail.createdAt)}
            </Descriptions.Item>
            <Descriptions.Item label="操作名称">
              <Typography.Text code copyable>
                {detail.action}
              </Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label="执行角色">
              {roleName(detail)}
            </Descriptions.Item>
            <Descriptions.Item label="管理员 ID">
              {detail.adminUserId ?? "-"}
            </Descriptions.Item>
            <Descriptions.Item label="目标类型">
              {detail.targetType ?? "-"}
            </Descriptions.Item>
            <Descriptions.Item label="目标 ID">
              {detail.targetId ?? "-"}
            </Descriptions.Item>
            <Descriptions.Item label="请求 ID">
              <Typography.Text copyable>{detail.requestId}</Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label="事件 ID">
              <Typography.Text copyable>{detail.id}</Typography.Text>
            </Descriptions.Item>
          </Descriptions>
        )}
      </Drawer>
    </PageContainer>
  );
}
