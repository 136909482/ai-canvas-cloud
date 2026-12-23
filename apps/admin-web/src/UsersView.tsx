import { lazy, useCallback, useEffect, useRef, useState } from "react";
import { useCan } from "@refinedev/core";
import type {
  AdminManagedUserSummary,
  AdminManagedUserStatus,
  AdminUserVerificationFilter,
} from "@ai-canvas-cloud/contracts";
import {
  PageContainer,
  ProTable,
  StatisticCard,
  type ProColumns,
  type ProFormInstance,
} from "@ant-design/pro-components";
import { Button, Flex, Grid, Space, Typography } from "antd";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { adminBreadcrumb } from "./adminBreadcrumb";
import { adminApi, AdminApiError } from "./api";
import {
  AccessDenied,
  Feedback,
  UserStatusTag,
  VerificationTag,
} from "./components";
import { formatBytes, formatDateTime, USER_STATUS_LABELS } from "./uiModel";

const UserDetailView = lazy(() =>
  import("./UserDetailView").then((module) => ({
    default: module.UserDetailView,
  })),
);

type UserFilters = {
  status?: AdminManagedUserStatus;
  verification?: AdminUserVerificationFilter;
  search?: string;
};

const pageSize = 30;

export function UsersView() {
  const { userId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { md, sm, lg, xl, xxl } = Grid.useBreakpoint();
  const { data: access, isLoading: accessLoading } = useCan({
    resource: "users",
    action: "user.read",
  });
  const [items, setItems] = useState<AdminManagedUserSummary[]>([]);
  const [filters, setFilters] = useState<UserFilters>({});
  const form = useRef<ProFormInstance>(undefined);
  const [cursors, setCursors] = useState<string[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestVersion = useRef(0);

  const load = useCallback(async () => {
    const version = ++requestVersion.current;
    if (!access?.can || userId) return;
    setLoading(true);
    setError(null);
    try {
      const response = await adminApi.users({
        cursor: cursors.at(-1),
        limit: pageSize,
        status: filters.status,
        verification: filters.verification,
        search: filters.search?.trim() || undefined,
      });
      if (version !== requestVersion.current) return;
      setItems(response.items);
      setNextCursor(response.nextCursor);
    } catch (cause) {
      if (version !== requestVersion.current) return;
      setItems([]);
      setNextCursor(null);
      setError(
        cause instanceof AdminApiError
          ? cause.message
          : "用户列表加载失败，请稍后重试",
      );
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [access?.can, userId, cursors, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  // Search terms may contain email addresses. Keep them in the mounted route only.
  useEffect(() => {
    if (!userId) form.current?.setFieldsValue(filters);
  }, [userId, filters]);

  function filterUsers(values: UserFilters) {
    setCursors([]);
    setFilters(values);
  }

  if (!accessLoading && access && !access.can)
    return <AccessDenied message="当前角色无权读取用户运营摘要" />;

  if (userId) {
    return (
      <UserDetailView
        key={userId}
        userId={userId}
        onBack={() => {
          if (location.state?.fromDirectory) void navigate(-1);
          else void navigate("/users", { replace: true });
        }}
      />
    );
  }

  const summary = items.reduce(
    (total, user) => ({
      active: total.active + Number(user.status === "active"),
      verified: total.verified + Number(user.emailVerified),
      workspaces: total.workspaces + user.workspaceCount,
      storage: total.storage + user.storageUsedBytes,
      sessions: total.sessions + user.activeSessionCount,
    }),
    { active: 0, verified: 0, workspaces: 0, storage: 0, sessions: 0 },
  );

  const columns: ProColumns<AdminManagedUserSummary>[] = [
    {
      title: "关键词",
      dataIndex: "search",
      hideInTable: true,
      fieldProps: {
        maxLength: 128,
        placeholder: "用户名、邮箱或编号",
        allowClear: true,
      },
    },
    {
      title: "用户",
      key: "identity",
      search: false,
      render: (_, user) => (
        <Flex vertical className="admin-record">
          <Link
            to={`/users/${encodeURIComponent(user.id)}`}
            state={{ fromDirectory: true }}
          >
            {user.username}
          </Link>
          <Typography.Text type="secondary" ellipsis={{ tooltip: user.email }}>
            {user.email}
          </Typography.Text>
          <Typography.Text type="secondary">
            编号 {user.userNumber}
          </Typography.Text>
          {!md && (
            <Typography.Text type="secondary">
              {formatBytes(user.storageUsedBytes)} · {user.workspaceCount}{" "}
              个工作区 · {user.activeSessionCount} 个会话
            </Typography.Text>
          )}
          {!sm && (
            <Space size={0}>
              <UserStatusTag status={user.status} />
              <VerificationTag verified={user.emailVerified} />
            </Space>
          )}
        </Flex>
      ),
    },
    {
      title: "账号状态",
      dataIndex: "status",
      width: 92,
      responsive: ["sm"],
      valueType: "select",
      valueEnum: USER_STATUS_LABELS,
      fieldProps: { placeholder: "全部状态" },
      render: (_, user) => <UserStatusTag status={user.status} />,
    },
    {
      title: "邮箱验证",
      dataIndex: "verification",
      width: 92,
      responsive: ["sm"],
      valueType: "select",
      valueEnum: { verified: "已验证", unverified: "未验证" },
      fieldProps: { placeholder: "全部状态" },
      render: (_, user) => <VerificationTag verified={user.emailVerified} />,
    },
    {
      title: "工作区",
      dataIndex: "workspaceCount",
      width: 76,
      responsive: ["xl"],
      align: "right",
      search: false,
    },
    {
      title: "存储用量",
      dataIndex: "storageUsedBytes",
      width: 120,
      responsive: ["md"],
      align: "right",
      search: false,
      render: (_, user) => (
        <Flex vertical>
          {formatBytes(user.storageUsedBytes)}
          {!xl && (
            <Typography.Text type="secondary">
              {user.workspaceCount} 个工作区
            </Typography.Text>
          )}
        </Flex>
      ),
    },
    {
      title: "有效会话",
      dataIndex: "activeSessionCount",
      width: 96,
      responsive: ["xl"],
      align: "right",
      search: false,
    },
    {
      title: "最近活动",
      dataIndex: "lastActiveAt",
      width: sm ? 158 : undefined,
      responsive: ["sm"],
      search: false,
      render: (_, user) => (
        <Flex vertical>
          {formatDateTime(user.lastActiveAt)}
          {md && !xl && (
            <Typography.Text type="secondary">
              {user.activeSessionCount} 个有效会话
            </Typography.Text>
          )}
        </Flex>
      ),
    },
    {
      title: "操作",
      valueType: "option",
      key: "action",
      width: sm ? 72 : 56,
      fixed: "right",
      render: (_, user) => (
        <Link
          to={`/users/${encodeURIComponent(user.id)}`}
          state={{ fromDirectory: true }}
        >
          详情
        </Link>
      ),
    },
  ];

  return (
    <PageContainer
      title="用户管理"
      breadcrumb={{ items: adminBreadcrumb("users") }}
    >
      <Feedback error={error} />
      <StatisticCard.Group className="admin-summary" direction="row">
        <StatisticCard
          statistic={{
            title: "本页用户",
            value: items.length,
            description: sm ? `第 ${cursors.length + 1} 页` : undefined,
          }}
        />
        <StatisticCard
          statistic={{
            title: "正常账号",
            value: summary.active,
            description: sm ? `邮箱已验证 ${summary.verified} 人` : undefined,
          }}
        />
        <StatisticCard
          statistic={{
            title: sm ? "存储用量" : "已验证",
            value: sm ? formatBytes(summary.storage) : summary.verified,
            description: sm
              ? `${summary.workspaces} 个工作区 · ${summary.sessions} 个有效会话`
              : undefined,
          }}
        />
      </StatisticCard.Group>
      <ProTable<AdminManagedUserSummary, UserFilters>
        rowKey="id"
        headerTitle="用户目录"
        columns={columns}
        dataSource={items}
        loading={loading || accessLoading}
        formRef={form}
        search={{
          labelWidth: "auto",
          span: lg ? 6 : sm ? 12 : 24,
          searchGutter: sm ? [20, 16] : [16, 12],
        }}
        onSubmit={filterUsers}
        onReset={() => filterUsers({})}
        options={{
          reload: () => void load(),
          fullScreen: !!sm,
          density: !!sm,
          setting: !!sm,
        }}
        pagination={false}
        tableLayout="fixed"
        size={md ? "middle" : "small"}
        scroll={xxl ? undefined : xl ? { x: 942 } : md ? { x: 738 } : undefined}
        locale={{ emptyText: "没有匹配当前条件的用户" }}
        footer={() => (
          <Flex justify="space-between" align="center" wrap gap={8}>
            <Typography.Text type="secondary">
              第 {cursors.length + 1} 页 · 每页最多 {pageSize} 条
            </Typography.Text>
            <Space>
              <Button
                disabled={loading || !cursors.length}
                onClick={() => setCursors(cursors.slice(0, -1))}
              >
                上一页
              </Button>
              <Button
                disabled={loading || !nextCursor}
                onClick={() => {
                  if (nextCursor) setCursors([...cursors, nextCursor]);
                }}
              >
                下一页
              </Button>
            </Space>
          </Flex>
        )}
      />
    </PageContainer>
  );
}
