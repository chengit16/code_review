'use client';

import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { parseProblemDetails } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  legacyHealthQuery,
  overviewEffectivenessQuery,
  overviewRepositoriesQuery,
  overviewSummaryQuery,
} from '../api/queries';

const DAY_OPTIONS = [7, 30, 90] as const;

const DASHBOARD_METRICS = [
  { key: 'completion', label: '评审完成率' },
  { key: 'publication', label: '评论发布率' },
  { key: 'helpful', label: '有效认可率' },
  { key: 'feedback', label: '反馈处理率' },
  { key: 'coverage', label: '文件评审覆盖率' },
] as const;

const FEEDBACK_SERIES = [
  { key: 'helpful', label: '已采纳', barClass: 'bg-success' },
  { key: 'false_positive', label: '误报', barClass: 'bg-destructive' },
  { key: 'ignored', label: '暂不处理', barClass: 'bg-warning' },
  { key: 'unmarked', label: '未评价', barClass: 'bg-muted/40' },
] as const;

const SEVERITY_LEVELS = [
  { key: 'critical', label: '严重', barClass: 'bg-destructive' },
  { key: 'high', label: '高危', barClass: 'bg-danger' },
  { key: 'medium', label: '中危', barClass: 'bg-warning' },
  { key: 'low', label: '低危', barClass: 'bg-accent' },
  { key: 'unclassified', label: '未分级', barClass: 'bg-muted/50' },
] as const;

const TIMING_LABELS: Record<string, string> = {
  queue: '首次排队',
  execution: '评审执行',
  elapsed: '端到端',
};

function formatPercent(ratio: { numerator: number; denominator: number }) {
  if (ratio.denominator <= 0) return '—';
  return `${Math.round((ratio.numerator / ratio.denominator) * 100)}%`;
}

function formatDelta(
  current: { numerator: number; denominator: number },
  previous: { numerator: number; denominator: number },
): { text: string; tone: 'up' | 'down' | 'flat' } | null {
  if (current.denominator <= 0 || previous.denominator <= 0) return null;
  const diff = Number(
    (
      100 *
      (current.numerator / current.denominator -
        previous.numerator / previous.denominator)
    ).toFixed(1),
  );
  if (diff === 0) return { text: '与上期持平', tone: 'flat' };
  return {
    text: `较上期 ${diff > 0 ? '↑' : '↓'} ${Math.abs(diff).toFixed(1)} 个百分点`,
    tone: diff > 0 ? 'up' : 'down',
  };
}

function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—';
  if (seconds < 60) return `${Number(seconds.toFixed(1))} 秒`;
  if (seconds < 3600) return `${Number((seconds / 60).toFixed(1))} 分`;
  return `${Number((seconds / 3600).toFixed(1))} 小时`;
}

function statusBadgeVariant(status: string): BadgeProps['variant'] {
  const lower = status.toLowerCase();
  if (lower === 'succeeded' || lower === 'complete' || lower === 'completed') {
    return 'success';
  }
  if (lower === 'running' || lower === 'queued' || lower === 'pending') {
    return 'warning';
  }
  if (lower === 'failed' || lower === 'error' || lower === 'partial') {
    return 'destructive';
  }
  return 'secondary';
}

/** 1:1 对齐 8781 的项目总览：项目/时间筛选、全平台运行摘要、核心指标环比、反馈趋势、项目对比与最近任务。 */
export function OverviewDashboard() {
  const [repositoryId, setRepositoryId] = useState('');
  const [days, setDays] = useState<(typeof DAY_OPTIONS)[number]>(7);
  const [refreshMessage, setRefreshMessage] = useState('');
  const [showTrendTable, setShowTrendTable] = useState(false);

  const overview = useQuery(overviewSummaryQuery());
  const health = useQuery(legacyHealthQuery());
  const repositories = useQuery(overviewRepositoriesQuery());
  const effectiveness = useQuery(
    overviewEffectivenessQuery(days, repositoryId),
  );

  const isRefreshing =
    overview.isFetching || health.isFetching || effectiveness.isFetching;

  const handleRefresh = async () => {
    setRefreshMessage('');
    const results = await Promise.allSettled([
      health.refetch(),
      overview.refetch(),
      effectiveness.refetch(),
    ]);
    const hasFailure = results.some(
      (item) => item.status === 'rejected' || item.value.isError,
    );
    setRefreshMessage(
      hasFailure ? '部分读取失败，已保留可用缓存数据。' : '概览读取完成',
    );
  };

  const runtimeAlerts = overview.data
    ? [
        {
          label: '评审执行异常',
          count: overview.data.summary.attention,
          href: '/jobs',
        },
        {
          label: '飞书通知失败',
          count: overview.data.summary.notification_failed,
          href: '/jobs',
        },
        {
          label: '合并事件需要恢复',
          count: overview.data.todo.events_attention,
          href: '/events',
        },
      ].filter((item) => item.count > 0)
    : [];

  const dashboard = effectiveness.data?.dashboard;
  const quality = effectiveness.data?.quality;
  const qualityCounts = quality?.summary;
  const trendRows = quality?.trend ?? [];
  const trendPeak = Math.max(
    1,
    ...trendRows.flatMap((row) =>
      FEEDBACK_SERIES.map((series) => row[series.key]),
    ),
  );

  const comparisonRows =
    repositoryId.length > 0
      ? (quality?.categories ?? []).map((item) => ({
          key: item.name,
          label: item.name,
          total: item.total,
          unmarked: item.unmarked,
          projectId: undefined as number | undefined,
        }))
      : (quality?.projects ?? []).map((item) => ({
          key: String(item.id),
          label: item.name,
          total: item.total,
          unmarked: item.unmarked,
          projectId: item.id,
        }));

  const sortedComparison = [...comparisonRows].sort(
    (a, b) => b.unmarked - a.unmarked || b.total - a.total,
  );

  const pendingSeverity =
    quality?.pending_severity ?? overview.data?.issue_todo?.severity_counts;
  const severityMax = Math.max(
    1,
    ...SEVERITY_LEVELS.map((level) => pendingSeverity?.[level.key] ?? 0),
  );

  return (
    <div className="space-y-5">
      {/* 顶部标题 + 项目/时间筛选 + 刷新 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">项目总览</h1>
        <section
          aria-label="总览筛选"
          className="flex flex-wrap items-center gap-2"
        >
          <select
            aria-label="项目筛选"
            className="h-9 rounded-lg border border-input bg-surface px-3 text-sm text-foreground outline-none focus:border-accent"
            disabled={isRefreshing}
            onChange={(event) => setRepositoryId(event.target.value)}
            value={repositoryId}
          >
            <option value="">全部项目</option>
            {(repositories.data ?? []).map((repo) => (
              <option key={repo.id} value={String(repo.id)}>
                {repo.name}
              </option>
            ))}
          </select>

          <fieldset
            aria-label="统计时间"
            className="inline-flex rounded-lg border border-border bg-surface p-0.5"
          >
            {DAY_OPTIONS.map((option) => (
              <button
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  days === option
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted hover:text-foreground',
                )}
                disabled={isRefreshing}
                key={option}
                onClick={() => setDays(option)}
                type="button"
              >
                近 {option} 天
              </button>
            ))}
          </fieldset>

          <Button
            aria-label="刷新概览"
            disabled={isRefreshing}
            onClick={() => void handleRefresh()}
            size="sm"
            variant="secondary"
          >
            <RefreshCw
              className={cn('size-3.5', isRefreshing && 'animate-spin')}
            />
            <span>刷新概览</span>
          </Button>
        </section>
      </div>

      {refreshMessage ? (
        <p className="text-xs text-muted" role="status">
          {refreshMessage}
        </p>
      ) : null}

      {/* 全平台运行摘要条 */}
      <section
        aria-label="全平台运行摘要"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="default">全平台实时</Badge>
          <Badge
            variant={health.data?.status === 'ok' ? 'success' : 'secondary'}
          >
            API: {health.data?.status ?? '检测中'}
          </Badge>
          <Badge
            variant={
              health.data?.worker === 'running' ? 'success' : 'destructive'
            }
          >
            Worker:{' '}
            {health.data?.worker === 'running'
              ? '运行中'
              : (health.data?.worker ?? '检测中')}
          </Badge>
          {health.data?.auth_mode ? (
            <Badge variant="outline">鉴权: {health.data.auth_mode}</Badge>
          ) : null}
        </div>

        {overview.data ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Link
              className="rounded-md border border-border bg-bg px-2.5 py-1 font-medium text-foreground hover:border-accent/50 hover:text-accent"
              href="/jobs"
            >
              排队{' '}
              <strong>
                {overview.data.activity?.queued ?? overview.data.summary.queued}
              </strong>{' '}
              · 运行中{' '}
              <strong>
                {overview.data.activity?.running ??
                  overview.data.summary.running}
              </strong>
            </Link>
            {runtimeAlerts.map((item) => (
              <Link
                className="rounded-md border border-danger/30 bg-danger/10 px-2.5 py-1 font-medium text-danger hover:bg-danger/15"
                href={item.href}
                key={item.label}
              >
                {item.label} <strong>{item.count}</strong> ›
              </Link>
            ))}
          </div>
        ) : null}
      </section>

      {/* 核心指标区：优先展示 8781 图表版 5 项核心比率，缺省回退基础 4 卡 */}
      {dashboard ? (
        <section
          aria-label="项目核心指标"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
        >
          {DASHBOARD_METRICS.map(({ key, label }) => {
            const ratio = dashboard.current[key];
            const prior = dashboard.previous[key];
            const delta = formatDelta(ratio, prior);
            return (
              <Card key={key}>
                <CardHeader className="pb-1.5">
                  <span className="text-xs font-medium text-muted">
                    {label}
                  </span>
                  <CardTitle className="text-2xl">
                    {formatPercent(ratio)}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-1 text-xs">
                  <div className="text-muted">
                    本期 {ratio.numerator} / {ratio.denominator}
                  </div>
                  {delta ? (
                    <div
                      className={cn(
                        'font-medium',
                        delta.tone === 'up'
                          ? 'text-success'
                          : delta.tone === 'down'
                            ? 'text-danger'
                            : 'text-muted',
                      )}
                    >
                      {delta.text}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            );
          })}
        </section>
      ) : null}

      {overview.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : overview.isError ? (
        <Card className="border-danger/40">
          <CardHeader>
            <CardTitle className="text-danger">加载运行概览失败</CardTitle>
            <CardDescription role="alert">
              {parseProblemDetails(overview.error).message}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              onClick={() => overview.refetch()}
              size="sm"
              variant="secondary"
            >
              重试
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* 基础运行统计 4 卡片 */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between text-muted">
                  <span className="text-xs font-medium">活动队列</span>
                  <Activity className="size-4 text-accent" />
                </div>
                <CardTitle className="text-2xl">
                  {(overview.data.activity?.running ??
                    overview.data.summary.running) +
                    (overview.data.activity?.queued ??
                      overview.data.summary.queued)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted">
                执行中{' '}
                {overview.data.activity?.running ??
                  overview.data.summary.running}{' '}
                · 排队{' '}
                {overview.data.activity?.queued ?? overview.data.summary.queued}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between text-muted">
                  <span className="text-xs font-medium">已完成任务</span>
                  <CheckCircle2 className="size-4 text-success" />
                </div>
                <CardTitle className="text-2xl">
                  {overview.data.summary.complete}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted">
                累计 {overview.data.summary.total} · 已接入{' '}
                {overview.data.summary.repositories} 个仓库
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between text-muted">
                  <span className="text-xs font-medium">待关注异常</span>
                  <AlertTriangle className="size-4 text-warning" />
                </div>
                <CardTitle className="text-2xl">
                  {overview.data.summary.attention}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted">
                通知失败 {overview.data.summary.notification_failed} ·
                预合入异常{' '}
                {overview.data.todo.premerge_failed +
                  overview.data.todo.premerge_partial}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <span className="text-xs font-medium text-muted">
                  去重开放问题
                </span>
                <CardTitle className="text-2xl">
                  {overview.data.issue_todo?.open_count ?? '-'}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-1.5 text-xs">
                {overview.data.issue_todo?.severity_counts ? (
                  <>
                    <Badge variant="destructive">
                      严重 {overview.data.issue_todo.severity_counts.critical}
                    </Badge>
                    <Badge variant="warning">
                      高 {overview.data.issue_todo.severity_counts.high}
                    </Badge>
                  </>
                ) : (
                  <span className="text-muted">等待数据</span>
                )}
              </CardContent>
            </Card>
          </div>

          {/* 评审反馈与趋势图 */}
          {qualityCounts ? (
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    评审反馈与趋势（近 {days} 天）
                  </CardTitle>
                  <CardDescription>
                    有效发现 {qualityCounts.total} 条 · 已处理{' '}
                    {qualityCounts.total - qualityCounts.unmarked} 条
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    onClick={() => setShowTrendTable((prev) => !prev)}
                    size="sm"
                    variant="outline"
                  >
                    {showTrendTable ? '收起反馈数据' : '查看反馈数据'}
                  </Button>
                  <Link
                    className="text-xs font-medium text-accent hover:underline"
                    href="/findings"
                  >
                    前往 Findings ›
                  </Link>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {FEEDBACK_SERIES.map((series) => {
                    const count = qualityCounts[series.key];
                    const share =
                      qualityCounts.total > 0
                        ? `${((count / qualityCounts.total) * 100).toFixed(1)}%`
                        : '—';
                    return (
                      <div
                        className="rounded-lg border border-border bg-bg p-3"
                        key={series.key}
                      >
                        <div className="flex items-center gap-2 text-xs text-muted">
                          <span
                            className={cn(
                              'size-2 rounded-full',
                              series.barClass,
                            )}
                          />
                          <span>{series.label}</span>
                        </div>
                        <div className="mt-1 flex items-baseline gap-2">
                          <span className="text-xl font-bold">{count}</span>
                          <span className="text-xs text-muted">占 {share}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {trendRows.length > 0 ? (
                  <div className="overflow-x-auto">
                    <div
                      className="flex h-36 items-end gap-2 border-b border-border px-2 pt-2 pb-1"
                      style={{
                        minWidth: `${Math.max(360, trendRows.length * 42)}px`,
                      }}
                    >
                      {trendRows.map((row) => (
                        <div
                          className="flex flex-1 flex-col items-center gap-1"
                          key={row.day}
                          title={`${row.day}: 已采纳 ${row.helpful} / 误报 ${row.false_positive} / 暂不处理 ${row.ignored} / 未评价 ${row.unmarked}`}
                        >
                          <div className="flex h-28 w-full items-end justify-center gap-0.5">
                            {FEEDBACK_SERIES.map((series) => {
                              const heightPct = Math.round(
                                (row[series.key] / trendPeak) * 100,
                              );
                              return (
                                <span
                                  className={cn(
                                    'w-2 rounded-t-sm transition-all',
                                    series.barClass,
                                  )}
                                  key={series.key}
                                  style={{
                                    height: `${row[series.key] > 0 ? Math.max(6, heightPct) : 0}%`,
                                  }}
                                />
                              );
                            })}
                          </div>
                          <span className="font-mono text-[10px] text-muted">
                            {row.day.slice(5)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {showTrendTable && trendRows.length > 0 ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>日期（UTC）</TableHead>
                        <TableHead className="text-right">已采纳</TableHead>
                        <TableHead className="text-right">误报</TableHead>
                        <TableHead className="text-right">暂不处理</TableHead>
                        <TableHead className="text-right">未评价</TableHead>
                        <TableHead className="text-right">总发现</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {trendRows.map((row) => (
                        <TableRow key={row.day}>
                          <TableCell className="font-mono text-xs">
                            {row.day}
                          </TableCell>
                          <TableCell className="text-right">
                            {row.helpful}
                          </TableCell>
                          <TableCell className="text-right">
                            {row.false_positive}
                          </TableCell>
                          <TableCell className="text-right">
                            {row.ignored}
                          </TableCell>
                          <TableCell className="text-right">
                            {row.unmarked}
                          </TableCell>
                          <TableCell className="text-right font-medium">
                            {row.total}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {/* 项目对比/类别分布 + 待反馈分级 & 耗时 P50/P90 */}
          {sortedComparison.length > 0 ||
          pendingSeverity !== undefined ||
          (dashboard?.timings.length ?? 0) > 0 ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle className="text-base">
                    {repositoryId ? '发现类别' : '项目对比'}
                  </CardTitle>
                  <Link
                    className="text-xs text-accent hover:underline"
                    href="/jobs"
                  >
                    查看评审任务
                  </Link>
                </CardHeader>
                <CardContent>
                  {sortedComparison.length === 0 ? (
                    <p className="text-sm text-muted">本期暂无有效发现。</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>
                            {repositoryId ? '类别' : '项目'}
                          </TableHead>
                          <TableHead className="text-right">有效发现</TableHead>
                          <TableHead className="text-right">待反馈</TableHead>
                          <TableHead className="text-right">处理率</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {sortedComparison.slice(0, 6).map((row) => {
                          const rate =
                            row.total > 0
                              ? Math.round(
                                  ((row.total - row.unmarked) / row.total) *
                                    100,
                                )
                              : null;
                          return (
                            <TableRow key={row.key}>
                              <TableCell className="font-medium">
                                {row.projectId !== undefined ? (
                                  <button
                                    className="text-left text-accent hover:underline"
                                    onClick={() =>
                                      setRepositoryId(String(row.projectId))
                                    }
                                    type="button"
                                  >
                                    {row.label}
                                  </button>
                                ) : (
                                  row.label
                                )}
                              </TableCell>
                              <TableCell className="text-right">
                                {row.total}
                              </TableCell>
                              <TableCell className="text-right font-medium text-warning">
                                {row.unmarked}
                              </TableCell>
                              <TableCell className="text-right text-xs">
                                {rate === null ? '—' : `${rate}%`}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>

              <div className="space-y-4">
                {pendingSeverity ? (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">
                        待反馈严重级别
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2.5">
                      {SEVERITY_LEVELS.map((level) => {
                        const count = pendingSeverity[level.key] ?? 0;
                        const pct = Math.round((count / severityMax) * 100);
                        return (
                          <div className="space-y-1" key={level.key}>
                            <div className="flex items-center justify-between text-xs">
                              <span>{level.label}</span>
                              <strong>{count}</strong>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-bg">
                              <div
                                className={cn(
                                  'h-full rounded-full',
                                  level.barClass,
                                )}
                                style={{
                                  width: `${count > 0 ? Math.max(4, pct) : 0}%`,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </CardContent>
                  </Card>
                ) : null}

                {dashboard && dashboard.timings.length > 0 ? (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">阶段耗时分布</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>阶段</TableHead>
                            <TableHead className="text-right">样本数</TableHead>
                            <TableHead className="text-right">P50</TableHead>
                            <TableHead className="text-right">P90</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {dashboard.timings.map((row) => (
                            <TableRow key={row.key}>
                              <TableCell className="font-medium">
                                {TIMING_LABELS[row.key] ?? row.key}
                              </TableCell>
                              <TableCell className="text-right text-xs text-muted">
                                {row.samples}
                              </TableCell>
                              <TableCell className="text-right text-xs">
                                {formatDuration(row.p50)}
                              </TableCell>
                              <TableCell className="text-right text-xs">
                                {formatDuration(row.p90)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* 最近评审任务 */}
          <Card className="p-0">
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <h2 className="text-sm font-semibold">最近评审任务</h2>
              <div className="flex items-center gap-3 text-xs">
                <Link className="text-accent hover:underline" href="/findings">
                  Findings 处置
                </Link>
                <Link className="text-accent hover:underline" href="/jobs">
                  全部任务
                </Link>
              </div>
            </div>
            {overview.data.recent.length === 0 ? (
              <p className="p-6 text-sm text-muted">暂无近期评审任务。</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ID</TableHead>
                    <TableHead>仓库</TableHead>
                    <TableHead>提交</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>门禁</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {overview.data.recent.map((job) => {
                    const displayStatus =
                      job.list_status ??
                      job.effective_status ??
                      job.status ??
                      'unknown';
                    const repoLabel =
                      job.repository_name ??
                      job.project_path ??
                      job.repo_name ??
                      `Job #${job.id}`;
                    return (
                      <TableRow key={job.id}>
                        <TableCell className="font-mono text-xs">
                          #{job.id}
                        </TableCell>
                        <TableCell className="font-medium">
                          {repoLabel}
                          {job.mr_iid ? (
                            <span className="ml-2 text-xs text-muted">
                              !{job.mr_iid}
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted">
                          {job.commit_sha ? job.commit_sha.slice(0, 10) : '-'}
                        </TableCell>
                        <TableCell>
                          <Badge variant={statusBadgeVariant(displayStatus)}>
                            {displayStatus}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {job.gate_decision ? (
                            <Badge variant="outline">{job.gate_decision}</Badge>
                          ) : (
                            <span className="text-xs text-muted">-</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
