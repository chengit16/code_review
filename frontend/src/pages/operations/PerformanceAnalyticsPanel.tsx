/** @description 运行监控「性能分析」诊断面板：核心体检卡、全链路阶段拆解、最慢任务榜与系统健康快照。 */
import { useQuery } from "@tanstack/react-query";
import { Card, Segmented, Space, Tag } from "antd";
import type { TableColumnsType } from "antd";
import { Link, useSearchParams } from "react-router-dom";

import { apiRequest } from "../../api/client";
import { ListTable as Table } from "../../ui/ListTable";
import { QueryState } from "../../ui/QueryState";
import { Status } from "../../ui/Status";
import { secondsText } from "../JobExecution";

export type PerformanceWindow = "24h" | "7d" | "30d";

export interface PerformanceAnalyticsResponse {
  window: PerformanceWindow;
  generated_at: string;
  summary: {
    total_jobs: number;
    completed_jobs: number;
    failed_jobs: number;
    failure_rate: number;
    retried_jobs: number;
    retry_rate: number;
    rate_limited_jobs: number;
    e2e_p50_seconds: number | null;
    e2e_p95_seconds: number | null;
    e2e_samples: number;
    queue_p50_seconds: number | null;
    queue_p95_seconds: number | null;
    queue_samples: number;
    execution_p50_seconds: number | null;
    execution_p95_seconds: number | null;
    execution_samples: number;
    total_tokens: number;
    total_costs: Array<{ currency: "CNY" | "USD"; total: string }>;
  };
  stage_breakdown: Array<{
    key: "queue" | "git_prepare" | "model_review" | "post_process";
    label: string;
    avg_seconds: number;
    p50_seconds: number | null;
    p95_seconds: number | null;
    share: number;
    samples: number;
  }>;
  bottleneck: string;
  slowest_jobs: Array<{
    job_id: number;
    repository_id: number;
    repository_name: string;
    source: string;
    mr_iid: number | null;
    status: string;
    total_seconds: number;
    queue_seconds: number;
    execution_seconds: number;
    slowest_stage: string;
    slowest_stage_label: string;
    slowest_stage_seconds: number;
    attempts: number;
    tokens: number;
    cost: { currency: "CNY" | "USD"; total: string } | null;
    created_at: string;
  }>;
  system_health: {
    api: {
      sample_count: number;
      p50_ms: number | null;
      p95_ms: number | null;
      slow_count: number;
      slow_threshold_ms: number;
      slow_routes: Array<{
        route: string;
        count: number;
        p50_ms: number;
        p95_ms: number;
        max_ms: number;
        slow_count: number;
      }>;
    };
    database: {
      connections_active: number;
      connections_max: number;
      size_bytes: number;
      top_tables: Array<{ name: string; rows: number; size_bytes: number }>;
    } | null;
    workers: {
      active_nodes: number;
      model_concurrency_limit: number;
      running_jobs: number;
      queued_jobs: number;
    };
  };
}

const WINDOW_OPTIONS: Array<{ label: string; value: PerformanceWindow }> = [
  { label: "近 24 小时", value: "24h" },
  { label: "近 7 天", value: "7d" },
  { label: "近 30 天", value: "30d" },
];

const STAGE_COLORS: Record<string, { hex: string; tag: string }> = {
  queue: { hex: "#faad14", tag: "gold" },
  git_prepare: { hex: "#1677ff", tag: "blue" },
  model_review: { hex: "#722ed1", tag: "purple" },
  post_process: { hex: "#52c41a", tag: "green" },
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatCostShort(cost: { currency: "CNY" | "USD"; total: string } | null | undefined): string {
  if (!cost) return "";
  const amount = Number(cost.total);
  if (!Number.isFinite(amount)) return "";
  const symbol = cost.currency === "CNY" ? "¥" : "$";
  if (amount > 0 && amount < 0.01) return `<${symbol}0.01`;
  return `${symbol}${amount.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}

/** 仅在「性能分析」分区激活时按选定时间窗查询，不抢占运行监控首屏。 */
export function PerformanceAnalyticsPanel({ token, active = true }: {
  /** 内存管理会话。 */ token: string;
  /** 分区可见时加载并低频刷新。 */ active?: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const rawWindow = params.get("perf_window");
  const windowKey: PerformanceWindow = rawWindow === "24h" || rawWindow === "30d" ? rawWindow : "7d";

  const query = useQuery({
    queryKey: ["operations-performance", windowKey],
    enabled: active,
    queryFn: ({ signal }) =>
      apiRequest<PerformanceAnalyticsResponse>(token, `/api/operations/performance?window=${windowKey}`, { signal }),
    refetchInterval: active ? 30000 : false,
  });

  function setWindow(nextWindow: PerformanceWindow) {
    const next = new URLSearchParams(params);
    next.set("perf_window", nextWindow);
    setParams(next);
  }

  const data = query.data;
  const summary = data?.summary;
  const apiHealth = data?.system_health.api;
  const dbHealth = data?.system_health.database;
  const workerHealth = data?.system_health.workers;

  const slowestColumns: TableColumnsType<PerformanceAnalyticsResponse["slowest_jobs"][number]> = [
    {
      title: "任务 / 项目",
      key: "job",
      width: "26%",
      render: (_, row) => (
        <div className="perf-job-cell">
          <Link to={`/jobs/${row.job_id}`} className="perf-job-link">
            {row.repository_name} #{row.job_id}
          </Link>
          <span className="operations-table-note">
            {row.source === "push" ? "目标分支 Push" : `${row.source === "premerge" ? "合并前" : "合并后"} MR${row.mr_iid ? ` !${row.mr_iid}` : ""}`}
          </span>
        </div>
      ),
    },
    {
      title: "状态",
      dataIndex: "status",
      width: "11%",
      render: (status: string) => <Status value={status} />,
    },
    {
      title: "端到端耗时",
      key: "total",
      width: "20%",
      render: (_, row) => (
        <>
          <strong>{secondsText(row.total_seconds)}</strong>
          <small className="operations-table-note">
            排队 {secondsText(row.queue_seconds)} · 执行 {secondsText(row.execution_seconds)}
          </small>
        </>
      ),
    },
    {
      title: "最慢阶段",
      key: "slowest_stage",
      width: "19%",
      render: (_, row) => (
        <Space size={6} wrap>
          <Tag color={STAGE_COLORS[row.slowest_stage]?.tag ?? "default"} style={{ marginInlineEnd: 0 }}>
            {row.slowest_stage_label}
          </Tag>
          <span>{secondsText(row.slowest_stage_seconds)}</span>
        </Space>
      ),
    },
    {
      title: "重试",
      dataIndex: "attempts",
      width: "9%",
      render: (attempts: number) =>
        attempts > 1 ? <Tag color="orange" style={{ marginInlineEnd: 0 }}>{attempts} 次</Tag> : `${attempts} 次`,
    },
    {
      title: "Token / 费用",
      key: "usage",
      width: "15%",
      render: (_, row) => (
        <>
          <span>{row.tokens > 0 ? row.tokens.toLocaleString("zh-CN") : "—"}</span>
          {row.cost && (
            <small className="operations-table-note" title={`${row.cost.currency === "CNY" ? "¥" : "$"}${row.cost.total}`}>
              {formatCostShort(row.cost)}
            </small>
          )}
        </>
      ),
    },
  ];

  const routeColumns: TableColumnsType<PerformanceAnalyticsResponse["system_health"]["api"]["slow_routes"][number]> = [
    {
      title: "接口路由",
      dataIndex: "route",
      render: (route: string) => <code className="perf-route-code">{route}</code>,
    },
    { title: "调用", dataIndex: "count", width: 68 },
    { title: "P50", dataIndex: "p50_ms", width: 78, render: (v: number) => formatMs(v) },
    {
      title: "P95",
      dataIndex: "p95_ms",
      width: 84,
      render: (v: number) => (
        <span className={v >= (apiHealth?.slow_threshold_ms ?? 500) ? "perf-slow-value" : undefined}>
          {formatMs(v)}
        </span>
      ),
    },
    {
      title: "慢请求",
      dataIndex: "slow_count",
      width: 72,
      render: (count: number) => (count > 0 ? <Tag color="red" style={{ marginInlineEnd: 0 }}>{count}</Tag> : "0"),
    },
  ];

  return (
    <div className="perf-analytics">
      <div className="perf-toolbar">
        <Segmented
          aria-label="统计时间窗"
          options={WINDOW_OPTIONS}
          value={windowKey}
          onChange={(val) => setWindow(val as PerformanceWindow)}
        />
        {summary && summary.total_costs.length > 0 && (
          <span className="operations-caption">
            窗口累计 {summary.total_jobs} 次评审 · {summary.total_tokens.toLocaleString("zh-CN")} Token ·{" "}
            {summary.total_costs.map(formatCostShort).join(" + ")}
          </span>
        )}
      </div>

      <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} />

      {data && summary && (
        <>
          {/* 1. 核心体检指标卡 */}
          <div className="perf-kpi-grid">
            <Card size="small" className="perf-kpi-card">
              <span className="perf-kpi-label">端到端耗时（P50 / P95）</span>
              <strong className="perf-kpi-value">
                {summary.e2e_samples > 0
                  ? `${secondsText(summary.e2e_p50_seconds)} / ${secondsText(summary.e2e_p95_seconds)}`
                  : "—"}
              </strong>
              <span className="operations-caption">{summary.e2e_samples} 个完成任务</span>
            </Card>
            <Card size="small" className="perf-kpi-card">
              <span className="perf-kpi-label">排队等待（P50 / P95）</span>
              <strong className="perf-kpi-value">
                {summary.queue_samples > 0
                  ? `${secondsText(summary.queue_p50_seconds)} / ${secondsText(summary.queue_p95_seconds)}`
                  : "—"}
              </strong>
              <span className="operations-caption">{summary.queue_samples} 个已启动任务</span>
            </Card>
            <Card size="small" className="perf-kpi-card">
              <span className="perf-kpi-label">失败率与限流</span>
              <strong className="perf-kpi-value">
                {(summary.failure_rate * 100).toFixed(1)}%
              </strong>
              <span className="operations-caption">
                失败 {summary.failed_jobs} · 重试 {summary.retried_jobs} · 429 限流 {summary.rate_limited_jobs}
              </span>
            </Card>
            <Card size="small" className="perf-kpi-card">
              <span className="perf-kpi-label">管理台接口 P95</span>
              <strong className="perf-kpi-value">{formatMs(apiHealth?.p95_ms)}</strong>
              <span className="operations-caption">
                慢请求（&gt;{apiHealth?.slow_threshold_ms ?? 500}ms）{apiHealth?.slow_count ?? 0} · 采样 {apiHealth?.sample_count ?? 0} 次
              </span>
            </Card>
          </div>

          {/* 2. 全链路耗时拆解条 */}
          <Card size="small" title="全链路耗时拆解">
            <div className="perf-stage-bar" role="img" aria-label="评审各阶段平均耗时占比">
              {data.stage_breakdown.map((stage) =>
                stage.share > 0 ? (
                  <div
                    key={stage.key}
                    className="perf-stage-segment"
                    style={{
                      width: `${Math.max(stage.share * 100, 1.5)}%`,
                      background: STAGE_COLORS[stage.key]?.hex ?? "#d9d9d9",
                    }}
                    title={`${stage.label}：均 ${secondsText(stage.avg_seconds)}（${Math.round(stage.share * 100)}%）`}
                  />
                ) : null,
              )}
            </div>
            <div className="perf-stage-legend">
              {data.stage_breakdown.map((stage) => (
                <div key={stage.key} className="perf-stage-item">
                  <span className="perf-stage-dot" style={{ background: STAGE_COLORS[stage.key]?.hex ?? "#d9d9d9" }} />
                  <span className="perf-stage-name">{stage.label}</span>
                  <strong>{secondsText(stage.avg_seconds)}</strong>
                  <span className="operations-caption">
                    {Math.round(stage.share * 100)}% · P95 {stage.samples > 0 ? secondsText(stage.p95_seconds) : "—"}
                  </span>
                </div>
              ))}
            </div>
            <p className="perf-bottleneck-note">{data.bottleneck}</p>
          </Card>

          {/* 3. 最慢 Top 10 任务 */}
          <Card size="small" title="最慢任务 Top 10" extra={<span className="operations-caption">按端到端总耗时降序</span>}>
            <Table
              rowKey="job_id"
              tableLayout="fixed"
              columns={slowestColumns}
              dataSource={data.slowest_jobs}
              size="small"
              pagination={false}
              scroll={{ x: 860 }}
              locale={{ emptyText: "当前时间窗内暂无已完成任务" }}
            />
          </Card>

          {/* 4. 系统与数据库健康快照 */}
          <div className="perf-health-grid">
            <Card
              size="small"
              title="管理台慢接口 Top 5"
              extra={<span className="operations-caption">当前服务进程内存采样</span>}
            >
              <Table
                rowKey="route"
                columns={routeColumns}
                dataSource={apiHealth?.slow_routes ?? []}
                size="small"
                pagination={false}
                locale={{ emptyText: "暂无接口采样数据" }}
              />
            </Card>
            <Card size="small" title="数据库与 Worker 健康快照">
              <div className="perf-infra-metrics">
                <div>
                  <span className="operations-caption">PostgreSQL 连接</span>
                  <strong>
                    {dbHealth ? `${dbHealth.connections_active} / ${dbHealth.connections_max}` : "—"}
                  </strong>
                </div>
                <div>
                  <span className="operations-caption">数据库总占用</span>
                  <strong>{dbHealth ? formatBytes(dbHealth.size_bytes) : "—"}</strong>
                </div>
                <div>
                  <span className="operations-caption">Worker 并发槽</span>
                  <strong>
                    {workerHealth
                      ? `${workerHealth.running_jobs} / ${workerHealth.model_concurrency_limit}`
                      : "—"}
                  </strong>
                  {workerHealth && (
                    <span className="operations-caption">
                      {workerHealth.active_nodes > 0 ? `${workerHealth.active_nodes} 节点在线` : "单节点运行"}
                      {workerHealth.queued_jobs > 0 ? ` · 排队 ${workerHealth.queued_jobs}` : ""}
                    </span>
                  )}
                </div>
              </div>
              {dbHealth && dbHealth.top_tables.length > 0 && (
                <Table
                  rowKey="name"
                  size="small"
                  pagination={false}
                  dataSource={dbHealth.top_tables}
                  columns={[
                    { title: "数据表", dataIndex: "name", render: (name: string) => <code>{name}</code> },
                    { title: "估计行数", dataIndex: "rows", width: 100, render: (n: number) => n.toLocaleString("zh-CN") },
                    { title: "占用体积", dataIndex: "size_bytes", width: 100, render: (b: number) => formatBytes(b) },
                  ]}
                />
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
