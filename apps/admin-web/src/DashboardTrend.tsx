import { useId, useState } from "react";
import type { AdminGenerationDailySummary } from "@ai-canvas-cloud/contracts";
import { ProCard } from "@ant-design/pro-components";
import { Badge, Empty, Flex, Segmented, Table, Typography } from "antd";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { generationTrend } from "./dashboardModel";
import { formatNumber } from "./uiModel";

const series = [
  { key: "text", label: "文本", color: "#7257e9" },
  { key: "image", label: "图片", color: "#1677ff" },
  { key: "video", label: "视频", color: "#13b8a6" },
] as const;

const counts = [
  { key: "total", label: "总量" },
  ...series,
  { key: "succeeded", label: "成功" },
  { key: "failed", label: "失败" },
  { key: "canceled", label: "取消" },
] as const;

export function DashboardTrend({
  days,
}: {
  days: AdminGenerationDailySummary[];
}) {
  const [mode, setMode] = useState("总量");
  const gradientId = useId();
  const { rows, totals } = generationTrend(days);
  const tick = { fill: "#737d8f", fontSize: 12 };
  return (
    <ProCard
      className="overview-trend"
      title="近 7 日生成趋势"
      extra={
        <Segmented
          aria-label="生成趋势视图"
          options={["总量", "分类", "明细"]}
          value={mode}
          onChange={setMode}
        />
      }
    >
      {mode === "明细" ? (
        <Table
          rowKey="date"
          aria-label="近 7 日生成明细"
          dataSource={rows}
          columns={[
            { title: "日期", dataIndex: "label", fixed: "left", width: 68 },
            ...counts.map(({ key, label }) => ({
              title: label,
              dataIndex: key,
              align: "right" as const,
              render: (value: number) => formatNumber(value),
            })),
          ]}
          scroll={{ x: 490 }}
          pagination={false}
          size="small"
        />
      ) : (
        <>
          <Flex align="center" justify="space-between" gap={8} wrap>
            <Typography.Text type="secondary">
              合计{" "}
              <Typography.Text strong>
                {formatNumber(totals.total)}
              </Typography.Text>{" "}
              次请求
            </Typography.Text>
            <Flex gap={14} wrap>
              {series.map(({ key, label, color }) => (
                <Badge
                  key={key}
                  color={color}
                  text={`${label} ${formatNumber(totals[key])}`}
                />
              ))}
            </Flex>
          </Flex>
          <div className="overview-chart">
            {!totals.total ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="近 7 日暂无生成请求"
              />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={rows}
                  margin={{ top: 16, right: 18, bottom: 0, left: 0 }}
                  aria-label={`近 7 日生成请求${mode}，共 ${formatNumber(totals.total)} 次`}
                >
                  <defs>
                    <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="0%"
                        stopColor="#1677ff"
                        stopOpacity={0.26}
                      />
                      <stop
                        offset="100%"
                        stopColor="#1677ff"
                        stopOpacity={0.02}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    vertical={false}
                    stroke="#e9edf3"
                    strokeDasharray="4 4"
                  />
                  <XAxis
                    dataKey="label"
                    tick={tick}
                    axisLine={false}
                    tickLine={false}
                    tickMargin={10}
                    minTickGap={8}
                  />
                  <YAxis
                    tick={tick}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                    width="auto"
                    tickMargin={8}
                  />
                  <Tooltip
                    cursor={
                      mode === "总量"
                        ? { stroke: "#91caff", strokeDasharray: "4 4" }
                        : { fill: "#f5f9ff" }
                    }
                    formatter={(value, name) => [
                      `${formatNumber(Number(value))} 次`,
                      String(name),
                    ]}
                    contentStyle={{
                      borderRadius: 8,
                      borderColor: "#edf0f4",
                      boxShadow: "0 4px 18px #132a5114",
                    }}
                  />
                  {mode === "总量" ? (
                    <Area
                      type="monotone"
                      dataKey="total"
                      name="总请求"
                      stroke="#1677ff"
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: "white", strokeWidth: 2 }}
                      activeDot={{ r: 5 }}
                      fill={`url(#${gradientId})`}
                      isAnimationActive={false}
                    />
                  ) : (
                    series.map(({ key, color, label }) => (
                      <Bar
                        key={key}
                        dataKey={key}
                        name={label}
                        fill={color}
                        stackId="requests"
                        maxBarSize={32}
                        isAnimationActive={false}
                      />
                    ))
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </>
      )}
    </ProCard>
  );
}
