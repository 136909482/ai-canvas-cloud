import { useState, useEffect, useCallback, useRef } from "react";
import { PageContainer, ProTable } from "@ant-design/pro-components";
import {
  Button,
  Checkbox,
  Drawer,
  Flex,
  Grid,
  Input,
  Select,
  Tag,
  Typography,
} from "antd";
import {
  ADMIN_IMAGE_TASK_PAGE_SIZE,
  ADMIN_IMAGE_TASK_MAX_PAGE,
  type AdminImageTaskLog,
  type AdminImageTaskPage,
  type AdminImageTaskQuery,
} from "@ai-canvas-cloud/contracts";
import { adminBreadcrumb } from "./adminBreadcrumb";
import { adminApi } from "./api";
import { Feedback } from "./components";
import { IMAGE_API_LABELS } from "./officialModelFilters";
import { formatDateTime } from "./uiModel";

const states = {
  queued: ["排队中", "default"],
  running: ["调用中", "processing"],
  succeeded: ["成功", "success"],
  failed: ["失败", "error"],
  canceled: ["已取消", "default"],
  skipped: ["已跳过", "default"],
} as const;
const reasonText: Record<string, string> = {
  authentication: "渠道鉴权失败",
  quota: "渠道余额或额度不足",
  rate_limited: "渠道限流",
  upstream: "上游服务异常",
  invalid_response: "未收到有效图片",
  safety: "内容审核未通过",
  invalid_request: "请求参数不支持",
  network: "连接中断，结果未确认",
  timeout: "上游超时或结果未确认",
  worker_interrupted: "任务执行中断",
  configuration: "渠道配置不可用",
  cooldown: "连续失败，暂停调用 5 分钟",
  deadline: "已达到任务时限",
  download: "上游图片下载失败",
  asset_upload: "生成成功，保存图片失败",
};
const billing = { reserved: "已预留", captured: "已扣除", released: "已退回" };
function statusBadge(status: keyof typeof states) {
  const [text, color] = states[status];
  return (
    <Tag color={color} style={{ margin: 0 }}>
      {text}
    </Tag>
  );
}
function duration(start: string, end: string | null) {
  if (!end) return "—";
  const ms = Math.max(0, new Date(end).getTime() - new Date(start).getTime());
  if (ms < 1000) return ms + " ms";
  return (ms / 1000).toFixed(1) + " 秒";
}
function summary(task: AdminImageTaskLog) {
  const attempts = task.attempts.filter((a) => a.status !== "skipped");
  const last = attempts.at(-1);
  if (!last) return task.attempts.length ? "全部跳过" : "—";
  return (
    <Flex vertical>
      <Typography.Text ellipsis={{ tooltip: last.providerName }}>
        {last.providerName}
      </Typography.Text>
      <Typography.Text
        type={attempts.length > 1 ? "warning" : "secondary"}
        style={{ fontSize: 12 }}
      >
        {attempts.length} 次调用
        {attempts.length > 1 && task.status === "succeeded"
          ? " · 切换成功"
          : ""}
      </Typography.Text>
    </Flex>
  );
}

function TaskDetails({ task }: { task: AdminImageTaskLog }) {
  const reason = task.failureCategory;
  return (
    <Flex vertical gap={16}>
      <Flex align="center" gap={8} wrap>
        <Typography.Text strong style={{ fontSize: 17 }}>
          {task.modelName}
        </Typography.Text>
        <Tag>{task.resolution}</Tag>
        {statusBadge(task.status)}
      </Flex>
      <Flex vertical gap={5}>
        <Typography.Text type="secondary">任务 ID</Typography.Text>
        <Typography.Text copyable style={{ overflowWrap: "anywhere" }}>
          {task.id}
        </Typography.Text>
        <Typography.Text>
          UID {task.userNo} · {formatDateTime(task.createdAt)} ·{" "}
          {billing[task.billingStatus]} {task.price} 积分
        </Typography.Text>
        {reason && (
          <Typography.Text type="danger">
            {reason === "upstream"
              ? "未获得可用结果"
              : (reasonText[reason] ?? "任务失败")}
          </Typography.Text>
        )}
      </Flex>
      <Typography.Text strong>渠道调用明细</Typography.Text>
      {task.attempts.length === 0 && (
        <Typography.Text type="secondary">
          {task.status === "queued"
            ? "正在排队，尚未调用渠道"
            : "暂无逐次调用记录"}
        </Typography.Text>
      )}
      {task.attempts.map((a) => (
        <div
          key={a.priority}
          style={{
            borderLeft:
              "3px solid " +
              {
                succeeded: "#28a671",
                failed: "#ed6a5e",
                running: "#1677ff",
                skipped: "#c8cdd5",
              }[a.status],
            paddingLeft: 14,
          }}
        >
          <Flex align="center" wrap gap={8}>
            <Typography.Text strong>
              {a.priority} · {a.providerName}
            </Typography.Text>
            {statusBadge(a.status)}
            <Typography.Text type="secondary">
              {a.status === "skipped"
                ? ""
                : duration(a.startedAt, a.completedAt)}
            </Typography.Text>
          </Flex>
          <Flex vertical gap={3} style={{ marginTop: 5 }}>
            <Typography.Text style={{ overflowWrap: "anywhere" }}>
              {IMAGE_API_LABELS[a.imageApiProtocol]}
            </Typography.Text>
            <Typography.Text type="secondary">
              {formatDateTime(a.startedAt)}
              {a.httpStatus ? ` · HTTP ${a.httpStatus}` : ""}
            </Typography.Text>
            {a.reason && (
              <Typography.Text
                type={a.status === "failed" ? "danger" : "secondary"}
              >
                {reasonText[a.reason] ?? "调用异常"}
              </Typography.Text>
            )}
          </Flex>
        </div>
      ))}
    </Flex>
  );
}

export default function OfficialTaskLog() {
  const { sm, lg, xl } = Grid.useBreakpoint();
  const [page, setPage] = useState<AdminImageTaskPage>({ items: [], total: 0 });
  const [query, setQuery] = useState<AdminImageTaskQuery>({});
  const [keyword, setKeyword] = useState("");
  const [selected, setSelected] = useState<AdminImageTaskLog | null>(null);
  const selectedId = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pollFailures, setPollFailures] = useState(0);
  const sequence = useRef(0);
  const quietPolls = useRef(0);
  const detail = selected;
  const pageLimit = ADMIN_IMAGE_TASK_MAX_PAGE * ADMIN_IMAGE_TASK_PAGE_SIZE;
  const load = useCallback(
    async (quiet = false) => {
      const id = ++sequence.current;
      if (!quiet) {
        quietPolls.current = 0;
        setLoading(true);
      }
      try {
        const result = await adminApi.officialImageTasks({
          ...query,
          detailId: selectedId.current ?? undefined,
          skipTotal: quiet && ++quietPolls.current % 6 !== 0,
        });
        if (sequence.current !== id) return;
        setSelected(
          (previous) =>
            previous &&
            (result.detail?.id === previous.id
              ? result.detail
              : (result.items.find((item) => item.id === previous.id) ??
                previous)),
        );
        setPage((previous) => ({
          ...result,
          total: result.total ?? previous.total,
        }));
        setError(null);
        setPollFailures(0);
      } catch {
        if (sequence.current === id) {
          setPollFailures((count) => count + 1);
          setError("任务日志加载失败，正在自动重试。");
        }
      } finally {
        if (sequence.current === id) setLoading(false);
      }
    },
    [query],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const running =
    detail?.status === "queued" ||
    detail?.status === "running" ||
    page.items.some(
      (item) => item.status === "running" || item.status === "queued",
    );
  useEffect(() => {
    if ((!running && !error) || loading) return;
    const delay = Math.min(60_000, 5000 * 2 ** Math.min(pollFailures, 4));
    const timer = setTimeout(() => void load(!error), delay);
    return () => clearTimeout(timer);
  }, [running, page, load, loading, error, pollFailures]);
  const filter = (patch: AdminImageTaskQuery) =>
    setQuery({ ...query, ...patch, page: 1 });
  return (
    <PageContainer
      title="任务日志"
      breadcrumb={{ items: adminBreadcrumb("image-tasks") }}
    >
      <Feedback error={error} />
      {(page.total ?? 0) > pageLimit && (
        <Typography.Text type="secondary">
          共 {page.total} 条记录，当前可翻阅最近 {pageLimit}{" "}
          条。请使用筛选条件查看更早的任务。
        </Typography.Text>
      )}
      <ProTable<AdminImageTaskLog>
        rowKey="id"
        headerTitle="官方图片生成"
        dataSource={page.items}
        search={false}
        loading={loading}
        size={sm ? "middle" : "small"}
        tableLayout="fixed"
        options={{
          reload: () => void load(),
          density: !!sm,
          setting: !!lg,
          fullScreen: !!sm,
        }}
        tableExtraRender={() => (
          <Flex align="center" gap={10} wrap style={{ paddingBottom: 14 }}>
            <Input
              style={{ width: sm ? 302 : "100%" }}
              value={keyword}
              maxLength={120}
              allowClear
              aria-label="搜索任务"
              placeholder="模型、服务商、任务 ID 或 UID"
              onChange={(event) => {
                setKeyword(event.target.value);
                if (!event.target.value) filter({ keyword: "" });
              }}
              onPressEnter={() => filter({ keyword })}
            />
            <Select
              aria-label="任务状态"
              style={{ width: 118 }}
              allowClear
              placeholder="全部状态"
              value={query.status}
              options={Object.entries(states)
                .filter(([key]) => key !== "skipped")
                .map(([value, [label]]) => ({ value, label }))}
              onChange={(status) => filter({ status })}
            />
            <Checkbox
              checked={!!query.withFailures}
              onChange={(e) => filter({ withFailures: e.target.checked })}
            >
              含失败调用
            </Checkbox>
            <Button type="primary" onClick={() => filter({ keyword })}>
              查询
            </Button>
          </Flex>
        )}
        pagination={{
          current: query.page ?? 1,
          pageSize: ADMIN_IMAGE_TASK_PAGE_SIZE,
          total: Math.min(page.total ?? 0, pageLimit),
          showSizeChanger: false,
          hideOnSinglePage: true,
          onChange: (current) => setQuery({ ...query, page: current }),
        }}
        locale={{ emptyText: "暂无符合条件的生成任务" }}
        columns={[
          {
            title: "模型 / 用户",
            key: "model",
            render: (_, item) => (
              <Flex vertical>
                <Typography.Text strong ellipsis={{ tooltip: item.modelName }}>
                  {item.modelName}
                </Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  UID {item.userNo} · {item.resolution} ·{" "}
                  {item.operationType === "generate" ? "生成" : "编辑"}
                </Typography.Text>
                {!lg && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {formatDateTime(item.createdAt)}
                  </Typography.Text>
                )}
              </Flex>
            ),
          },
          {
            title: "任务状态",
            key: "status",
            width: 80,
            render: (_, item) => statusBadge(item.status),
          },
          {
            title: "最近渠道",
            key: "channel",
            responsive: ["sm"],
            width: xl ? 160 : 126,
            render: (_, item) => summary(item),
          },
          {
            title: "积分",
            key: "price",
            responsive: ["md"],
            width: 90,
            render: (_, item) => `${billing[item.billingStatus]} ${item.price}`,
          },
          {
            title: "总耗时",
            key: "duration",
            responsive: ["xl"],
            width: 90,
            render: (_, item) => duration(item.createdAt, item.completedAt),
          },
          {
            title: "提交时间",
            dataIndex: "createdAt",
            responsive: ["lg"],
            width: 168,
            render: (_, item) => formatDateTime(item.createdAt),
          },
          {
            title: "操作",
            key: "action",
            width: 58,
            render: (_, item) => (
              <Button
                className="admin-table-action"
                type="link"
                onClick={() => {
                  selectedId.current = item.id;
                  setSelected(item);
                }}
              >
                明细
              </Button>
            ),
          },
        ]}
      />
      <Drawer
        title="任务详情"
        open={!!detail}
        onClose={() => {
          selectedId.current = null;
          setSelected(null);
        }}
        width={sm ? 520 : "100%"}
      >
        {detail && <TaskDetails task={detail} />}
      </Drawer>
    </PageContainer>
  );
}
