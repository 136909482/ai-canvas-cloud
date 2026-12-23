import { useEffect, useState } from "react";
import type { SystemUpdateStatusResponse } from "@ai-canvas-cloud/contracts";
import {
  Alert,
  Button,
  Descriptions,
  Flex,
  Grid,
  Modal,
  Skeleton,
  Tag,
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

export function SystemUpdateView() {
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

  function requestUpdate() {
    Modal.confirm({
      title: "确认更新系统",
      content: "更新期间管理后台会短暂断开，服务恢复后页面将继续显示结果。",
      okText: "开始更新",
      cancelText: "取消",
      centered: true,
      async onOk() {
        setRequesting(true);
        setError(null);
        try {
          const result = await adminApi.requestSystemUpdate();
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
                    ? "正在自动刷新发布进度，更新期间服务可能短暂断开。"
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
              <Flex justify="end">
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
                  onClick={requestUpdate}
                >
                  拉取并更新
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
