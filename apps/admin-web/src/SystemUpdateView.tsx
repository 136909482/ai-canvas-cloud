import { useEffect, useState } from "react";
import type {
  SystemUpdateStatusResponse,
  SystemUpdateRecord,
  SystemRelease,
} from "@ai-canvas-cloud/contracts";
import {
  Alert,
  Button,
  Descriptions,
  Flex,
  Grid,
  Modal,
  Skeleton,
  Tag,
  Table,
  Typography,
} from "antd";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { DownloadOutlined, ReloadOutlined } from "@ant-design/icons";
import { adminApi } from "./api";
import { Feedback } from "./components";
import { adminBreadcrumb } from "./adminBreadcrumb";
import { formatDateTime } from "./uiModel";

const STATE_LABELS: Record<SystemUpdateStatusResponse["state"], string> = {
  idle: "空闲",
  queued: "等待执行",
  running: "正在更新",
  succeeded: "最近更新成功",
  failed: "最近更新失败",
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "系统更新服务暂时不可用";
}

function digest(value: string | null) {
  return value ? (
    <Typography.Text className="admin-record" code copyable>
      {value}
    </Typography.Text>
  ) : (
    <Typography.Text type="secondary">暂无镜像信息</Typography.Text>
  );
}

function statusColor(state: SystemUpdateStatusResponse["state"]) {
  if (state === "succeeded") return "success";
  if (state === "failed") return "error";
  if (state === "queued" || state === "running") return "processing";
  return "default";
}

const modules = {
  web: "普通网站",
  "admin-web": "管理后台",
  backend: "后端服务",
  database: "数据库",
};
type ModuleKey = keyof typeof modules;
const keys = Object.keys(modules) as ModuleKey[];
const stages: Record<string, string> = {
  download: "拉取镜像",
  verify: "校验文件",
  deploy: "备份和部署",
  switch: "切换版本",
  health: "检查站点",
  complete: "完成",
};
function version(release: SystemRelease | null | undefined, key: ModuleKey) {
  if (!release) return "—";
  return key === "database"
    ? release.migration
    : release.version + " · " + release.modules[key].slice(0, 8);
}

export function SystemUpdateView() {
  const [history, setHistory] = useState<SystemUpdateRecord[]>([]);
  const { md } = Grid.useBreakpoint();
  const [status, setStatus] = useState<SystemUpdateStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh(silent = false) {
    if (!silent) setLoading(true);
    try {
      const next = await adminApi.systemUpdate();
      setStatus(next);
      if (next.enabled && next.state !== "queued" && next.state !== "running")
        setHistory((await adminApi.systemUpdateHistory()).items);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    if (status?.state !== "queued" && status?.state !== "running") return;
    const timer = window.setInterval(() => void refresh(true), 4_000);
    return () => window.clearInterval(timer);
  }, [status?.state]);

  const changed = keys.filter(
    (key) =>
      status?.candidate &&
      status.candidate.modules[key] !== status.current?.modules[key],
  );
  const impact = !status?.candidate
    ? "等待服务器核对版本清单，更新时可能短暂断开。"
    : changed.includes("backend") || changed.includes("database")
      ? "需要备份数据库并重新启动应用，后台会自动恢复进度。"
      : changed.length
        ? "仅切换前端资源，刷新页面后生效。"
        : "模块内容一致。";
  function requestUpdate(rollback = false) {
    Modal.confirm({
      title: rollback ? "回退前端版本" : "确认更新系统",
      content: rollback
        ? "将前端恢复到上一个兼容版本，刷新页面后生效。"
        : impact,
      okText: rollback ? "确认回退" : "开始更新",
      cancelText: "取消",
      centered: true,
      async onOk() {
        setRequesting(true);
        setError(null);
        try {
          const result = rollback
            ? await adminApi.rollbackSystemUpdate()
            : await adminApi.requestSystemUpdate();
          setStatus((current) =>
            current
              ? {
                  ...current,
                  state: result.state,
                  requestId: result.requestId,
                  startedAt: null,
                  finishedAt: null,
                  message: null,
                }
              : current,
          );
        } catch (cause) {
          setError(errorMessage(cause));
          throw cause;
        } finally {
          setRequesting(false);
        }
      },
    });
  }

  const busy = status?.state === "queued" || status?.state === "running";
  const summary = !status?.enabled
    ? "当前环境未启用在线更新"
    : busy
      ? STATE_LABELS[status.state]
      : status.state === "failed"
        ? "上次更新未完成"
        : status.updateAvailable
          ? "发现可用更新"
          : status.currentDigest && status.latestDigest
            ? "已是最新版本"
            : "暂无可比较的镜像";
  return (
    <PageContainer
      title="系统更新"
      breadcrumb={{ items: adminBreadcrumb("updates") }}
      extra={
        <Button
          icon={<ReloadOutlined />}
          loading={loading}
          disabled={requesting}
          onClick={() => void refresh()}
        >
          检查更新
        </Button>
      }
    >
      <Feedback error={error} />
      {status ? (
        <Flex vertical gap={16}>
          <ProCard
            title="版本信息"
            extra={
              <Tag color={status.enabled ? "success" : "default"}>
                {status.enabled ? "在线更新已启用" : "在线更新未启用"}
              </Tag>
            }
          >
            <Flex vertical gap={20}>
              <Alert
                showIcon
                type={
                  status.state === "failed"
                    ? "error"
                    : status.enabled &&
                        !busy &&
                        !status.updateAvailable &&
                        !!status.latestDigest &&
                        !!status.currentDigest
                      ? "success"
                      : "info"
                }
                message={summary}
                description={
                  busy
                    ? (stages[status.phase ?? ""] ?? "等待执行") +
                      " · " +
                      (status.durationSeconds ?? 0) +
                      " 秒"
                    : `上次检查于 ${formatDateTime(status.checkedAt)}`
                }
              />
              <Descriptions layout="vertical" column={md ? 2 : 1} size="small">
                <Descriptions.Item label="当前镜像">
                  {digest(status.currentDigest)}
                </Descriptions.Item>
                <Descriptions.Item label="最新镜像">
                  {digest(status.latestDigest)}
                </Descriptions.Item>
              </Descriptions>
              <Table
                rowKey="key"
                pagination={false}
                size="small"
                scroll={{ x: 480 }}
                dataSource={keys.map((key) => ({
                  key,
                  name: modules[key],
                  current: version(status.current, key),
                  next: version(status.candidate, key),
                }))}
                columns={[
                  { title: "模块", dataIndex: "name" },
                  { title: "当前版本", dataIndex: "current" },
                  { title: "候选版本", dataIndex: "next" },
                  {
                    title: "变更",
                    render: (_, row) =>
                      status.candidate ? (
                        changed.includes(row.key) ? (
                          <Tag color="blue">待更新</Tag>
                        ) : (
                          "一致"
                        )
                      ) : (
                        "待核对"
                      ),
                  },
                ]}
              />
              {status.candidate && (
                <Typography.Text>
                  {status.candidate.commit.slice(0, 12)} ·{" "}
                  {formatDateTime(status.candidate.publishedAt)} ·{" "}
                  {status.candidate.note}
                </Typography.Text>
              )}
              {status.updateAvailable && (
                <Typography.Text type="secondary">{impact}</Typography.Text>
              )}
              <Flex justify="end" gap={8} wrap>
                {status.rollbackAvailable && (
                  <Button
                    disabled={busy || requesting || loading}
                    onClick={() => requestUpdate(true)}
                  >
                    回退前端
                  </Button>
                )}
                <Button
                  type="primary"
                  icon={<DownloadOutlined />}
                  disabled={
                    !status.enabled ||
                    !status.updateAvailable ||
                    busy ||
                    loading ||
                    !!error
                  }
                  loading={requesting}
                  onClick={() => requestUpdate()}
                >
                  {status.state === "failed" ? "重试更新" : "一键更新"}
                </Button>
              </Flex>
            </Flex>
          </ProCard>
          <ProCard
            title="最近一次更新"
            extra={
              <Tag color={statusColor(status.state)}>
                {STATE_LABELS[status.state]}
              </Tag>
            }
          >
            {status.requestId || status.startedAt || status.finishedAt ? (
              <Descriptions
                column={md ? 2 : 1}
                size="small"
                className="admin-record"
              >
                <Descriptions.Item label="开始时间">
                  {formatDateTime(status.startedAt)}
                </Descriptions.Item>
                <Descriptions.Item label="完成时间">
                  {formatDateTime(status.finishedAt)}
                </Descriptions.Item>
                <Descriptions.Item label="请求 ID" span={2}>
                  {status.requestId ? (
                    <Typography.Text copyable>
                      {status.requestId}
                    </Typography.Text>
                  ) : (
                    "—"
                  )}
                </Descriptions.Item>
              </Descriptions>
            ) : (
              <Typography.Text type="secondary">暂无更新记录</Typography.Text>
            )}
          </ProCard>
          {history.length > 0 && (
            <ProCard title="更新历史">
              <Table
                rowKey="requestId"
                size="small"
                scroll={{ x: 580 }}
                pagination={{ pageSize: 6, hideOnSinglePage: true }}
                dataSource={history}
                columns={[
                  {
                    title: "时间",
                    render: (_, item) => formatDateTime(item.finishedAt),
                  },
                  {
                    title: "操作",
                    render: (_, item) =>
                      item.action === "rollback" ? "回退" : "更新",
                  },
                  {
                    title: "镜像摘要",
                    render: (_, item) => item.digest.slice(7, 19),
                  },
                  {
                    title: "耗时",
                    render: (_, item) => item.durationSeconds + " 秒",
                  },
                  {
                    title: "结果",
                    render: (_, item) => (
                      <Tag color={statusColor(item.state)}>
                        {item.state === "succeeded"
                          ? "成功"
                          : (stages[item.phase] ?? "更新") + "失败"}
                      </Tag>
                    ),
                  },
                ]}
              />
            </ProCard>
          )}
        </Flex>
      ) : (
        loading && (
          <ProCard>
            <Skeleton active paragraph={{ rows: 6 }} />
          </ProCard>
        )
      )}
    </PageContainer>
  );
}
