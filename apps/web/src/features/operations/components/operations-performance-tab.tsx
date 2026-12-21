'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { operationsPerformanceQuery } from '../api/queries';

export type PerformanceWindow = '24h' | '7d' | '30d';

const WINDOW_OPTIONS: Array<{ label: string; value: PerformanceWindow }> = [
  { label: '近 24 小时', value: '24h' },
  { label: '近 7 天', value: '7d' },
  { label: '近 30 天', value: '30d' },
];

const STAGE_COLORS: Record<string, string> = {
  queue: '#faad14',
  git_prepare: '#1677ff',
  model_review: '#722ed1',
  post_process: '#52c41a',
};

const STATUS_LABELS: Record<string, string> = {
  complete: '已完成',
  partial: '部分完成',
  failed: '失败',
  queued: '排队中',
  running: '运行中',
  skipped: '已跳过',
  cancelled: '已取消',
};

function formatSeconds(sec: unknown): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec)) return '—';
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}m ${s}s`;
}

function formatMs(ms: unknown): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}

function formatBytes(bytes: unknown): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatCostShort(cost: unknown): string {
  if (!cost || typeof cost !== 'object') return '';
  const c = cost as { currency?: string; total?: string | number };
  const amount = Number(c.total);
  if (!Number.isFinite(amount)) return '';
  const symbol = c.currency === 'CNY' ? '¥' : '$';
  if (amount > 0 && amount < 0.01) return `<${symbol}0.01`;
  return `${symbol}${amount.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** 运行监控 Tab 2：性能分析诊断面板（核心体检卡、四阶段耗时拆解条、最慢任务 Top 10、慢接口与数据库健康快照）。 */
export function OperationsPerformanceTab({
  windowKey,
  onWindowChange,
  active,
}: {
  windowKey: PerformanceWindow;
  onWindowChange: (next: PerformanceWindow) => void;
  active: boolean;
}) {
  const query = useQuery({
    ...operationsPerformanceQuery(windowKey),
    enabled: active,
    refetchInterval: active ? 30_000 : false,
  });

  const data = query.data;
  const summary = (data?.summary ?? null) as Record<string, unknown> | null;
  const stageBreakdown = Array.isArray(data?.stage_breakdown)
    ? (data.stage_breakdown as Array<Record<string, unknown>>)
    : [];
  const slowestJobs = Array.isArray(data?.slowest_jobs)
    ? (data.slowest_jobs as Array<Record<string, unknown>>)
    : [];
  const systemHealth = (data?.system_health ?? null) as Record<
    string,
    unknown
  > | null;
  const apiHealth = (systemHealth?.api ?? null) as Record<
    string,
    unknown
  > | null;
  const dbHealth = (systemHealth?.database ?? null) as Record<
    string,
    unknown
  > | null;
  const workerHealth = (systemHealth?.workers ?? null) as Record<
    string,
    unknown
  > | null;
  const slowRoutes = Array.isArray(apiHealth?.slow_routes)
    ? (apiHealth.slow_routes as Array<Record<string, unknown>>)
    : [];
  const topTables = Array.isArray(dbHealth?.top_tables)
    ? (dbHealth.top_tables as Array<Record<string, unknown>>)
    : [];
  const totalCosts = Array.isArray(summary?.total_costs)
    ? (summary.total_costs as Array<Record<string, unknown>>)
    : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <fieldset
          aria-label="统计时间窗"
          className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5"
        >
          {WINDOW_OPTIONS.map((opt) => (
            <Button
              key={opt.value}
              onClick={() => onWindowChange(opt.value)}
              size="sm"
              type="button"
              variant={windowKey === opt.value ? 'default' : 'ghost'}
            >
              {opt.label}
            </Button>
          ))}
        </fieldset>
        {summary && totalCosts.length > 0 ? (
          <span className="text-xs text-muted">
            窗口累计 {Number(summary.total_jobs ?? 0)} 次评审 ·{' '}
            {Number(summary.total_tokens ?? 0).toLocaleString('zh-CN')} Token ·{' '}
            {totalCosts.map(formatCostShort).filter(Boolean).join(' + ')}
          </span>
        ) : null}
      </div>

      {query.isPending ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
      ) : !data || !summary ? (
        <Card>
          <CardContent className="py-8 text-center text-xs text-muted">
            当前时间窗暂无性能统计数据。
          </CardContent>
        </Card>
      ) : (
        <>
          {/* 1. 核心体检指标卡 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardContent className="space-y-1 p-4">
                <div className="text-xs text-muted">
                  端到端耗时（P50 / P95）
                </div>
                <div className="text-xl font-bold text-foreground">
                  {Number(summary.e2e_samples ?? 0) > 0
                    ? `${formatSeconds(summary.e2e_p50_seconds)} / ${formatSeconds(summary.e2e_p95_seconds)}`
                    : '—'}
                </div>
                <div className="text-[11px] text-muted">
                  {Number(summary.e2e_samples ?? 0)} 个完成任务
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-1 p-4">
                <div className="text-xs text-muted">排队等待（P50 / P95）</div>
                <div className="text-xl font-bold text-foreground">
                  {Number(summary.queue_samples ?? 0) > 0
                    ? `${formatSeconds(summary.queue_p50_seconds)} / ${formatSeconds(summary.queue_p95_seconds)}`
                    : '—'}
                </div>
                <div className="text-[11px] text-muted">
                  {Number(summary.queue_samples ?? 0)} 个已启动任务
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-1 p-4">
                <div className="text-xs text-muted">失败率与限流</div>
                <div className="text-xl font-bold text-foreground">
                  {(Number(summary.failure_rate ?? 0) * 100).toFixed(1)}%
                </div>
                <div className="text-[11px] text-muted">
                  失败 {Number(summary.failed_jobs ?? 0)} · 重试{' '}
                  {Number(summary.retried_jobs ?? 0)} · 429 限流{' '}
                  {Number(summary.rate_limited_jobs ?? 0)}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-1 p-4">
                <div className="text-xs text-muted">管理台接口 P95</div>
                <div className="text-xl font-bold text-foreground">
                  {formatMs(apiHealth?.p95_ms)}
                </div>
                <div className="text-[11px] text-muted">
                  慢请求（&gt;{Number(apiHealth?.slow_threshold_ms ?? 500)}ms）
                  {Number(apiHealth?.slow_count ?? 0)} · 采样{' '}
                  {Number(apiHealth?.sample_count ?? 0)} 次
                </div>
              </CardContent>
            </Card>
          </div>

          {/* 2. 全链路耗时拆解条 */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">全链路耗时拆解</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div
                aria-label="评审各阶段平均耗时占比"
                className="flex h-3 w-full overflow-hidden rounded-full bg-secondary"
                role="img"
              >
                {stageBreakdown.map((stage) => {
                  const share = Number(stage.share ?? 0);
                  if (share <= 0) return null;
                  const key = String(stage.key ?? '');
                  return (
                    <div
                      key={key}
                      style={{
                        width: `${Math.max(share * 100, 1.5)}%`,
                        backgroundColor: STAGE_COLORS[key] ?? '#d9d9d9',
                      }}
                      title={`${String(stage.label ?? key)}：均 ${formatSeconds(stage.avg_seconds)}（${Math.round(share * 100)}%）`}
                    />
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {stageBreakdown.map((stage) => {
                  const key = String(stage.key ?? '');
                  const share = Number(stage.share ?? 0);
                  const samples = Number(stage.samples ?? 0);
                  return (
                    <div
                      className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-2"
                      key={key}
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="inline-block size-2.5 rounded-full"
                          style={{
                            backgroundColor: STAGE_COLORS[key] ?? '#d9d9d9',
                          }}
                        />
                        <span className="font-medium text-foreground">
                          {String(stage.label ?? key)}
                        </span>
                      </div>
                      <div className="text-right">
                        <div className="font-semibold text-foreground">
                          {formatSeconds(stage.avg_seconds)}
                        </div>
                        <div className="text-[11px] text-muted">
                          {Math.round(share * 100)}% · P95{' '}
                          {samples > 0 ? formatSeconds(stage.p95_seconds) : '—'}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {typeof data.bottleneck === 'string' && data.bottleneck ? (
                <p className="rounded-lg bg-secondary/30 px-3 py-2 text-foreground">
                  {data.bottleneck}
                </p>
              ) : null}
            </CardContent>
          </Card>

          {/* 3. 最慢任务 Top 10 */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm">最慢任务 Top 10</CardTitle>
              <span className="text-xs text-muted">按端到端总耗时降序</span>
            </CardHeader>
            <CardContent>
              {slowestJobs.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted">
                  当前时间窗内暂无已完成任务
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table className="min-w-[740px] table-fixed">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[26%]">任务 / 项目</TableHead>
                        <TableHead className="w-[11%]">状态</TableHead>
                        <TableHead className="w-[20%]">端到端耗时</TableHead>
                        <TableHead className="w-[19%]">最慢阶段</TableHead>
                        <TableHead className="w-[9%]">重试</TableHead>
                        <TableHead className="w-[15%]">Token / 费用</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {slowestJobs.map((row) => {
                        const jid = Number(row.job_id ?? 0);
                        const st = String(row.status ?? '');
                        const attempts = Number(row.attempts ?? 1);
                        const tokens = Number(row.tokens ?? 0);
                        const costText = formatCostShort(row.cost);
                        const sourceText =
                          row.source === 'push'
                            ? '目标分支 Push'
                            : `${row.source === 'premerge' ? '合并前' : '合并后'} MR${row.mr_iid ? ` !${String(row.mr_iid)}` : ''}`;
                        return (
                          <TableRow key={jid}>
                            <TableCell className="text-xs">
                              <Link
                                className="block truncate font-medium text-accent hover:underline"
                                href={`/jobs/${jid}`}
                                title={`${String(row.repository_name ?? '项目')} #${jid}`}
                              >
                                {String(row.repository_name ?? '项目')} #{jid}
                              </Link>
                              <div className="truncate text-[11px] text-muted">
                                {sourceText}
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  st === 'complete'
                                    ? 'success'
                                    : st === 'failed'
                                      ? 'destructive'
                                      : st === 'partial'
                                        ? 'warning'
                                        : 'secondary'
                                }
                              >
                                {STATUS_LABELS[st] ?? st}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs">
                              <div className="font-semibold text-foreground">
                                {formatSeconds(row.total_seconds)}
                              </div>
                              <div className="text-[11px] text-muted">
                                排队 {formatSeconds(row.queue_seconds)} · 执行{' '}
                                {formatSeconds(row.execution_seconds)}
                              </div>
                            </TableCell>
                            <TableCell className="text-xs">
                              <Badge className="mr-1.5" variant="outline">
                                {String(
                                  row.slowest_stage_label ??
                                    row.slowest_stage ??
                                    '—',
                                )}
                              </Badge>
                              <span>
                                {formatSeconds(row.slowest_stage_seconds)}
                              </span>
                            </TableCell>
                            <TableCell className="text-xs">
                              {attempts > 1 ? (
                                <Badge variant="warning">{attempts} 次</Badge>
                              ) : (
                                <span>{attempts} 次</span>
                              )}
                            </TableCell>
                            <TableCell className="text-xs">
                              <div>
                                {tokens > 0
                                  ? tokens.toLocaleString('zh-CN')
                                  : '—'}
                              </div>
                              {costText ? (
                                <div className="text-[11px] text-muted">
                                  {costText}
                                </div>
                              ) : null}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 4. 管理台慢接口 Top 5 & 数据库与 Worker 健康快照 */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm">管理台慢接口 Top 5</CardTitle>
                <span className="text-xs text-muted">当前服务进程内存采样</span>
              </CardHeader>
              <CardContent>
                {slowRoutes.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted">
                    暂无接口采样数据
                  </p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>接口路由</TableHead>
                        <TableHead>调用</TableHead>
                        <TableHead>P50</TableHead>
                        <TableHead>P95</TableHead>
                        <TableHead>慢请求</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {slowRoutes.map((route) => {
                        const p95 = Number(route.p95_ms ?? 0);
                        const slowCount = Number(route.slow_count ?? 0);
                        const threshold = Number(
                          apiHealth?.slow_threshold_ms ?? 500,
                        );
                        return (
                          <TableRow key={String(route.route ?? '')}>
                            <TableCell className="font-mono text-xs">
                              {String(route.route ?? '')}
                            </TableCell>
                            <TableCell className="text-xs">
                              {Number(route.count ?? 0)}
                            </TableCell>
                            <TableCell className="text-xs">
                              {formatMs(route.p50_ms)}
                            </TableCell>
                            <TableCell
                              className={`text-xs ${p95 >= threshold ? 'font-semibold text-danger' : ''}`}
                            >
                              {formatMs(p95)}
                            </TableCell>
                            <TableCell className="text-xs">
                              {slowCount > 0 ? (
                                <Badge variant="destructive">{slowCount}</Badge>
                              ) : (
                                '0'
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">
                  数据库与 Worker 健康快照
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg border border-border px-3 py-2">
                    <div className="text-[11px] text-muted">
                      PostgreSQL 连接
                    </div>
                    <div className="mt-0.5 font-semibold text-foreground">
                      {dbHealth
                        ? `${Number(dbHealth.connections_active ?? 0)} / ${Number(dbHealth.connections_max ?? 0)}`
                        : '—'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border px-3 py-2">
                    <div className="text-[11px] text-muted">数据库总占用</div>
                    <div className="mt-0.5 font-semibold text-foreground">
                      {dbHealth ? formatBytes(dbHealth.size_bytes) : '—'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border px-3 py-2">
                    <div className="text-[11px] text-muted">Worker 并发槽</div>
                    <div className="mt-0.5 font-semibold text-foreground">
                      {workerHealth
                        ? `${Number(workerHealth.running_jobs ?? 0)} / ${Number(workerHealth.model_concurrency_limit ?? 0)}`
                        : '—'}
                    </div>
                    {workerHealth ? (
                      <div className="text-[11px] text-muted">
                        {Number(workerHealth.active_nodes ?? 0) > 0
                          ? `${Number(workerHealth.active_nodes)} 节点在线`
                          : '单节点运行'}
                        {Number(workerHealth.queued_jobs ?? 0) > 0
                          ? ` · 排队 ${Number(workerHealth.queued_jobs)}`
                          : ''}
                      </div>
                    ) : null}
                  </div>
                </div>

                {topTables.length > 0 ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>数据表</TableHead>
                        <TableHead>估计行数</TableHead>
                        <TableHead>占用体积</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {topTables.map((tb) => (
                        <TableRow key={String(tb.name ?? '')}>
                          <TableCell className="font-mono text-xs">
                            {String(tb.name ?? '')}
                          </TableCell>
                          <TableCell className="text-xs">
                            {Number(tb.rows ?? 0).toLocaleString('zh-CN')}
                          </TableCell>
                          <TableCell className="text-xs">
                            {formatBytes(tb.size_bytes)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : null}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
