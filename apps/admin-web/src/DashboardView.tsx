import { useEffect, useReducer, useState } from "react";
import { useCan } from "@refinedev/core";
import type {
  AdminDashboardResponse,
  AdminDependencyHealth,
  GenerationFailureCategory,
} from "@ai-canvas-cloud/contracts";
import {
  PageContainer,
  ProCard,
  StatisticCard,
} from "@ant-design/pro-components";
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CloudServerOutlined,
  DatabaseOutlined,
  PictureOutlined,
  ReloadOutlined,
  RightOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  UserAddOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Badge,
  Button,
  Flex,
  Popover,
  Progress,
  Skeleton,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import { Link } from "react-router";
import { adminApi, AdminApiError } from "./api";
import { AccessDenied } from "./components";
import { DashboardTrend } from "./DashboardTrend";
import {
  formatDuration,
  generationQuality,
  quotaUsage,
  rateComparison,
} from "./dashboardModel";
import { adminPath } from "./navigation";
import { formatBytes, formatNumber, formatPercent } from "./uiModel";
import "./dashboard.css";

const FAILURE_LABELS: Record<GenerationFailureCategory, string> = {
  network: "网络与连接",
  authentication: "服务商鉴权",
  rate_limited: "限流或配额",
  upstream: "上游服务异常",
  invalid_response: "响应格式异常",
  asset_upload: "资产保存失败",
  unknown: "其他异常",
};

const HEALTH_ERROR_LABELS: Record<
  NonNullable<AdminDependencyHealth["error"]>,
  string
> = {
  connection_refused: "连接被拒绝",
  timeout: "连接超时",
  authentication_failed: "认证失败",
  permission_denied: "权限不足",
  bucket_unavailable: "存储桶不可用",
  unknown: "未知异常",
};

const updatedTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function TodayMetrics({ data }: { data: AdminDashboardResponse }) {
  const { today, yesterdaySamePeriod: previous } = data.generation;
  const metrics = [
    {
      title: "今日 AI 请求",
      icon: <ThunderboltOutlined />,
      color: "#1677ff",
      value: today.requests,
      previous: previous.requests,
      tip: "今天发起的文本、图片和视频生成请求数",
    },
    {
      title: "生成结果",
      icon: <PictureOutlined />,
      color: "#0aa58e",
      value: today.results,
      previous: previous.results,
      tip: "今天发起的请求所产出的结果数，一次请求可包含多个结果",
    },
    {
      title: "活跃创作者",
      icon: <TeamOutlined />,
      color: "#7257e9",
      value: today.activeCreators,
      previous: previous.activeCreators,
      tip: "今天至少发起一次生成请求的用户数",
    },
    {
      title: "新增用户",
      icon: <UserAddOutlined />,
      color: "#ef8a12",
      value: data.registrations.today,
      previous: data.registrations.yesterdaySamePeriod,
      tip: "今天注册且未注销的用户数",
    },
  ];
  return (
    <section className="overview-metrics" aria-label="今日核心指标">
      {metrics.map(({ title, tip, icon, color, value, previous }) => {
        const delta = value - previous;
        return (
          <StatisticCard
            key={title}
            statistic={{
              title: <Tooltip title={tip}>{title}</Tooltip>,
              value,
              valueStyle: { fontSize: 30, fontWeight: 600 },
            }}
            chartPlacement="right"
            chart={
              <span className="overview-icon" style={{ color }}>
                {icon}
              </span>
            }
            footer={
              <Flex align="center" justify="space-between" gap={4} wrap>
                <Typography.Text type="secondary">较昨日同期</Typography.Text>
                <Tooltip title={`昨日同期 ${formatNumber(previous)}`}>
                  <Typography.Text
                    type={
                      delta > 0 ? "success" : delta < 0 ? "danger" : "secondary"
                    }
                  >
                    {delta === 0 ? (
                      "持平"
                    ) : (
                      <>
                        {delta > 0 ? (
                          <ArrowUpOutlined aria-label="增加" />
                        ) : (
                          <ArrowDownOutlined aria-label="减少" />
                        )}{" "}
                        {formatNumber(Math.abs(delta))}
                      </>
                    )}
                  </Typography.Text>
                </Tooltip>
              </Flex>
            }
          />
        );
      })}
    </section>
  );
}

function GenerationQuality({
  generation,
}: {
  generation: AdminDashboardResponse["generation"];
}) {
  const { today, yesterdaySamePeriod, failures } = generation;
  const { rate, change, inProgress } = generationQuality(
    today,
    yesterdaySamePeriod,
  );
  const outcomes = [
    { name: "成功", count: today.succeeded, color: "#13b8a6" },
    { name: "失败", count: today.failed, color: "#ff5656" },
    { name: "取消", count: today.canceled, color: "#b8c2d0" },
    { name: "进行中", count: inProgress, color: "#1677ff" },
  ];
  return (
    <ProCard
      title="今日生成质量"
      tooltip="成功率按成功请求数除以成功与失败的请求总数计算，取消和进行中的请求不参与计算。"
      extra={
        today.failed > 0 && (
          <Popover
            trigger="click"
            title="今日失败原因"
            content={
              failures.length === 0 ? (
                "暂无分类数据"
              ) : (
                <Flex vertical gap={10} style={{ width: 224 }}>
                  {failures.map(({ category, count }) => (
                    <div key={category}>
                      <Flex justify="space-between">
                        <span>{FAILURE_LABELS[category]}</span>
                        <strong>{formatNumber(count)} 次</strong>
                      </Flex>
                      <Progress
                        percent={(count / today.failed) * 100}
                        strokeColor="#ff7875"
                        size="small"
                        showInfo={false}
                      />
                    </div>
                  ))}
                </Flex>
              )
            }
          >
            <Button danger size="small" type="link">
              失败原因 <RightOutlined />
            </Button>
          </Popover>
        )
      }
    >
      <div className="overview-quality">
        <Progress
          type="circle"
          size={128}
          strokeWidth={9}
          percent={rate ?? 0}
          strokeColor="#13b8a6"
          trailColor="#edf1f6"
          aria-label="今日生成成功率"
          format={() => (
            <Flex vertical gap={7}>
              <strong>{rate === null ? "—" : formatPercent(rate)}</strong>
              <Typography.Text type="secondary">成功率</Typography.Text>
            </Flex>
          )}
        />
        <Flex vertical gap={12} flex={1}>
          {outcomes.map(({ name, count, color }) => (
            <Flex align="center" justify="space-between" gap={8} key={name}>
              <Badge color={color} text={name} />
              <Typography.Text strong>{formatNumber(count)}</Typography.Text>
            </Flex>
          ))}
        </Flex>
      </div>
      <dl className="overview-list overview-quality-info">
        <div>
          <dt>成功率较昨日同期</dt>
          <dd>{rateComparison(change)}</dd>
        </div>
        <div>
          <dt>
            <Tooltip title="已成功或失败的请求中，95% 的完成耗时不超过此值。">
              P95 完成耗时
            </Tooltip>
          </dt>
          <dd>{formatDuration(today.p95DurationMs)}</dd>
        </div>
      </dl>
    </ProCard>
  );
}

function UserActivity({ data }: { data: AdminDashboardResponse }) {
  const { data: users } = useCan({ resource: "users", action: "user.read" });
  const { activity, registrations, authentication } = data;
  return (
    <ProCard
      title="用户活跃"
      extra={
        users?.can && (
          <Link to={adminPath("users")}>
            用户管理 <RightOutlined />
          </Link>
        )
      }
    >
      <dl className="overview-list">
        <div>
          <dt>
            <Tooltip
              title={`邮箱已验证 ${formatNumber(authentication.verifiedUsers)} 人，未验证 ${formatNumber(authentication.unverifiedUsers)} 人，已封禁 ${formatNumber(authentication.disabledUsers)} 人。`}
            >
              用户总数
            </Tooltip>
          </dt>
          <dd>{formatNumber(registrations.total)}</dd>
        </div>
        <div>
          <dt>近 24 小时活跃</dt>
          <dd>{formatNumber(activity.activeUsers24Hours)}</dd>
        </div>
        <div>
          <dt>近 7 日活跃</dt>
          <dd>{formatNumber(activity.activeUsers7Days)}</dd>
        </div>
        <div>
          <dt>有效会话</dt>
          <dd>{formatNumber(activity.activeSessions)}</dd>
        </div>
      </dl>
    </ProCard>
  );
}

function StorageUsage({
  storage,
}: {
  storage: AdminDashboardResponse["storage"];
}) {
  const { data: settings } = useCan({
    resource: "object-storage-settings",
    action: "object_storage_config.write",
  });
  const usage = quotaUsage(storage.usedBytes, storage.quotaBytes);
  return (
    <ProCard
      title="存储用量"
      extra={
        settings?.can && (
          <Link to={adminPath("storage")}>
            存储设置 <RightOutlined />
          </Link>
        )
      }
    >
      <Flex justify="space-between" align="baseline" gap={8} wrap>
        <Typography.Text strong>
          {formatBytes(storage.usedBytes)} / {formatBytes(storage.quotaBytes)}
        </Typography.Text>
        <Typography.Text type="secondary">
          {usage === null ? "无配额" : formatPercent(usage)}
        </Typography.Text>
      </Flex>
      <Progress
        aria-label="工作区存储配额使用率"
        percent={Math.min(100, usage ?? 0)}
        showInfo={false}
        strokeColor={usage !== null && usage >= 100 ? "#ff4d4f" : "#1677ff"}
      />
      <dl className="overview-list overview-storage">
        <div>
          <dt>已预留</dt>
          <dd>{formatBytes(storage.reservedBytes)}</dd>
        </div>
        <div>
          <dt>计费资产</dt>
          <dd>{formatNumber(storage.assetCount)} 个</dd>
        </div>
      </dl>
    </ProCard>
  );
}

function HealthChecks({
  services,
}: {
  services: AdminDashboardResponse["infrastructure"];
}) {
  return (
    <ProCard
      title="服务状态"
      tooltip="管理服务对数据库和对象存储的最近一次探测结果"
    >
      <Flex vertical gap={18}>
        {[
          {
            name: "PostgreSQL",
            icon: <DatabaseOutlined />,
            service: services.postgres,
          },
          {
            name: "对象存储",
            icon: <CloudServerOutlined />,
            service: services.objectStorage,
          },
        ].map(({ name, icon, service }) => (
          <Flex key={name} align="center" gap={12}>
            <span className="overview-service-icon">{icon}</span>
            <Flex vertical flex={1}>
              <Typography.Text strong>{name}</Typography.Text>
              <Typography.Text type="secondary">
                {service.ok
                  ? `响应 ${formatNumber(service.latencyMs)} ms`
                  : HEALTH_ERROR_LABELS[service.error ?? "unknown"]}
              </Typography.Text>
            </Flex>
            <Tag bordered={false} color={service.ok ? "success" : "error"}>
              {service.ok ? "正常" : "异常"}
            </Tag>
          </Flex>
        ))}
      </Flex>
    </ProCard>
  );
}

export function DashboardView() {
  const { data: access, isLoading: accessLoading } = useCan({
    resource: "dashboard",
    action: "dashboard.read",
  });
  const [dashboard, setDashboard] = useState<AdminDashboardResponse | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  useEffect(() => {
    if (!access?.can) return;
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const next = await adminApi.dashboard();
        if (!active) return;
        if (
          !next.generation?.today ||
          !next.generation.yesterdaySamePeriod ||
          !Array.isArray(next.generation.daily) ||
          !Array.isArray(next.generation.failures) ||
          !next.activity ||
          !next.authentication ||
          !next.registrations ||
          !next.storage ||
          !next.infrastructure?.postgres ||
          !next.infrastructure.objectStorage ||
          !Number.isFinite(Date.parse(next.generatedAt))
        ) {
          setError("运营数据不完整，请稍后重试");
          return;
        }
        setDashboard(next);
      } catch (cause) {
        if (active) {
          setError(
            cause instanceof AdminApiError && cause.status < 500
              ? cause.message
              : "运营概览加载失败，请稍后重试",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [access?.can, revision]);

  if (!accessLoading && !access?.can)
    return <AccessDenied message="当前角色无权读取运营聚合" />;

  return (
    <PageContainer
      title="运营概览"
      breadcrumb={{ items: [{ title: "首页" }, { title: "运营概览" }] }}
      extra={
        <Flex align="center" gap={16}>
          {dashboard && (
            <time className="overview-updated" dateTime={dashboard.generatedAt}>
              <span>上海时间 · </span>
              {updatedTime.format(new Date(dashboard.generatedAt))}
              <span> 更新</span>
            </time>
          )}
          <Button
            icon={<ReloadOutlined />}
            aria-label="刷新运营概览"
            loading={loading}
            disabled={accessLoading}
            onClick={refresh}
          >
            刷新
          </Button>
        </Flex>
      }
    >
      <div className="overview">
        {error && (
          <Alert
            type="error"
            showIcon
            message={error}
            description={dashboard ? "当前显示上次成功加载的数据。" : undefined}
            action={
              <Button size="small" onClick={refresh}>
                重试
              </Button>
            }
          />
        )}
        {dashboard ? (
          <>
            <TodayMetrics data={dashboard} />
            <div className="overview-analysis">
              <DashboardTrend days={dashboard.generation.daily} />
              <GenerationQuality generation={dashboard.generation} />
            </div>
            <div className="overview-resources">
              <UserActivity data={dashboard} />
              <StorageUsage storage={dashboard.storage} />
              <HealthChecks services={dashboard.infrastructure} />
            </div>
          </>
        ) : (
          !error && (
            <ProCard>
              <Skeleton active paragraph={{ rows: 8 }} />
            </ProCard>
          )
        )}
      </div>
    </PageContainer>
  );
}
