'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Info, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { Badge } from '@/components/ui/badge';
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
  overviewModelsQuery,
  overviewRepositoriesQuery,
  overviewSummaryQuery,
} from '../api/queries';
import { FailuresDetailSheet, QualitySamplesSheet } from './overview-drawers';

const DAY_OPTIONS = [7, 30, 90] as const;

const DASHBOARD_METRICS = [
  {
    key: 'completion',
    label: '评审完成率',
    basis: '覆盖完整的评审 / 已结束的完成、部分完成和失败任务',
  },
  {
    key: 'publication',
    label: '评论发布率',
    basis: '成功发送的 GitLab 行内评论 / 生成记录',
  },
  {
    key: 'helpful',
    label: '有效认可率',
    basis: '已采纳 /（已采纳 + 误报）',
  },
  {
    key: 'feedback',
    label: '反馈处理率',
    basis: '已反馈的发现 / 有效发现',
  },
  {
    key: 'coverage',
    label: '文件评审覆盖率',
    basis: '已评审及复用的文件 / 已知应审文件，豁免单列',
  },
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

const PIE_COLORS = [
  '#3081f7',
  '#12bfc4',
  '#ee9750',
  '#804bd1',
  '#5eb834',
  '#56779e',
  '#bf615a',
  '#477a4a',
] as const;

const TIMING_LABELS: Record<string, string> = {
  queue: '首次排队',
  execution: '评审执行',
  elapsed: '端到端',
};

function formatPercent(ratio: { numerator: number; denominator: number }) {
  if (ratio.denominator <= 0) return '—';
  return `${Number(((100 * ratio.numerator) / ratio.denominator).toFixed(1))}%`;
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

const PUB_STATE_LABELS: Record<string, string> = {
  sent: '已发送',
  failed: '发送失败',
  queued: '排队中',
  pending: '待处理',
  skipped: '已跳过',
  superseded: '已失效',
};

/** 1:1 对齐 8781 的项目总览：URL 深链同步、首次接入引导、双维视图、3 抽屉下钻与实时摘要。 */
export function OverviewDashboard() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();

  const repositoryId = searchParams.get('repository_id') ?? '';
  const rawDays = Number(searchParams.get('days'));
  const days: (typeof DAY_OPTIONS)[number] =
    rawDays === 30 || rawDays === 90 ? rawDays : 7;
  const panelView =
    searchParams.get('panel') === 'efficiency' ? 'efficiency' : 'quality';

  const sampleOpen = searchParams.get('sample_open') === '1';
  const rawSampleFeedback = searchParams.get('sample_feedback') ?? 'all';
  const sampleFeedback = (
    rawSampleFeedback === 'helpful' ||
    rawSampleFeedback === 'false_positive' ||
    rawSampleFeedback === 'ignored' ||
    rawSampleFeedback === 'unmarked'
      ? rawSampleFeedback
      : 'all'
  ) as 'all' | 'helpful' | 'false_positive' | 'ignored' | 'unmarked';
  const sampleCategory = searchParams.get('sample_category') ?? '';
  const sampleSeverity = searchParams.get('sample_severity') ?? 'all';
  const samplePage = Math.max(1, Number(searchParams.get('sample_page')) || 1);
  const sampleRepo =
    repositoryId || (searchParams.get('sample_repository') ?? '');

  const failureOpen = searchParams.get('failure_open') === '1';
  const failureKind =
    searchParams.get('failure_kind') === 'publication' ? 'publication' : 'job';
  const failureReason = searchParams.get('failure_reason') ?? '';
  const failurePage = Math.max(
    1,
    Number(searchParams.get('failure_page')) || 1,
  );

  const [refreshMessage, setRefreshMessage] = useState('');
  const [showTrendTable, setShowTrendTable] = useState(false);
  const [showMethodology, setShowMethodology] = useState(false);
  const [openMetricKey, setOpenMetricKey] = useState<string | null>(null);
  const [showDiagnosis, setShowDiagnosis] = useState(false);
  const [projectSortBy, setProjectSortBy] = useState<
    'unmarked' | 'total' | 'false_positive'
  >('unmarked');
  const [projectPage, setProjectPage] = useState(1);

  const updateParams = (mutate: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(searchParams.toString());
    mutate(next);
    const qs = next.toString();
    router.replace(qs.length > 0 ? `${pathname}?${qs}` : pathname, {
      scroll: false,
    });
  };

  const overview = useQuery(overviewSummaryQuery());
  const health = useQuery(legacyHealthQuery());
  const repositories = useQuery(overviewRepositoriesQuery());
  const effectiveness = useQuery(
    overviewEffectivenessQuery(days, repositoryId),
  );

  const needsOnboarding =
    session.canEdit &&
    repositories.isSuccess &&
    (repositories.data?.length ?? 0) === 0;
  const models = useQuery({
    ...overviewModelsQuery(),
    enabled: needsOnboarding,
  });
  const hasReadyModel = (models.data ?? []).some((item) =>
    Boolean(item.enabled && item.model && item.has_api_key),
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
      hasFailure
        ? '部分读取失败，请查看各区提示；已成功的数据仍保留。'
        : '概览读取完成',
    );
  };

  const runtimeAlerts = overview.data
    ? [
        {
          label: '评审执行异常',
          count: overview.data.summary.attention,
          href: '/jobs?view=attention',
        },
        {
          label: '飞书通知失败',
          count: overview.data.summary.notification_failed,
          href: '/jobs?view=notification_failed',
        },
        {
          label: '合并事件需要恢复',
          count: overview.data.todo.events_attention,
          href: '/events?status=needs_attention&actionable_only=true',
        },
      ].filter((item) => item.count > 0)
    : [];

  const dashboard = effectiveness.data?.dashboard;
  const quality = effectiveness.data?.quality;
  const qualityCounts = quality?.summary;
  const qualitySince = typeof quality?.since === 'string' ? quality.since : '';
  const qualityUntil = typeof quality?.until === 'string' ? quality.until : '';

  const failureCount = (dashboard?.failures ?? []).reduce(
    (sum, item) => sum + item.count,
    0,
  );
  const failedPubCount = dashboard?.publication_counts?.failed ?? 0;

  const trendRows = quality?.trend ?? [];
  const trendPeak = Math.max(
    1,
    ...trendRows.flatMap((row) =>
      FEEDBACK_SERIES.map((series) => row[series.key]),
    ),
  );

  const runTrend = dashboard?.trend ?? [];
  const runLeftMax = Math.max(
    1,
    ...runTrend.map((r) => Math.max(r.queued, r.completed, r.findings)),
  );
  const runRightMax = Math.max(250_000, ...runTrend.map((r) => r.tokens));

  const comparisonRows =
    repositoryId.length > 0
      ? (quality?.categories ?? []).map((item) => ({
          key: item.name,
          label: item.name,
          total: item.total,
          helpful: item.helpful,
          false_positive: item.false_positive,
          ignored: item.ignored,
          unmarked: item.unmarked,
          projectId: undefined as number | undefined,
          category: item.name,
        }))
      : (quality?.projects ?? []).map((item) => ({
          key: String(item.id),
          label: item.name,
          total: item.total,
          helpful: item.helpful,
          false_positive: item.false_positive,
          ignored: item.ignored,
          unmarked: item.unmarked,
          projectId: item.id,
          category: undefined as string | undefined,
        }));

  const sortedComparison = [...comparisonRows].sort((a, b) => {
    if (projectSortBy === 'total') return b.total - a.total;
    if (projectSortBy === 'false_positive') {
      return b.false_positive - a.false_positive || b.total - a.total;
    }
    return b.unmarked - a.unmarked || b.total - a.total;
  });
  const projectPageSize = 8;
  const projectTotalPages = Math.max(
    1,
    Math.ceil(sortedComparison.length / projectPageSize),
  );
  const safeProjectPage = Math.min(projectPage, projectTotalPages);
  const pagedComparison = sortedComparison.slice(
    (safeProjectPage - 1) * projectPageSize,
    safeProjectPage * projectPageSize,
  );
  const maxTimingP90 = Math.max(
    1,
    ...(dashboard?.timings ?? []).map((t) => Math.max(t.p50 ?? 0, t.p90 ?? 0)),
  );

  const pendingSeverity =
    quality?.pending_severity ?? overview.data?.issue_todo?.severity_counts;
  const severityMax = Math.max(
    1,
    ...SEVERITY_LEVELS.map((level) => pendingSeverity?.[level.key] ?? 0),
  );

  const openSampleDrawer = (opts: {
    feedback?: string;
    repositoryId?: number;
    category?: string;
    severity?: string;
  }) => {
    updateParams((next) => {
      for (const k of [...next.keys()]) {
        if (k.startsWith('sample_') || k.startsWith('failure_')) next.delete(k);
      }
      next.set('sample_open', '1');
      if (opts.feedback) next.set('sample_feedback', opts.feedback);
      if (opts.repositoryId !== undefined) {
        next.set('sample_repository', String(opts.repositoryId));
      }
      if (opts.category) next.set('sample_category', opts.category);
      if (opts.severity) next.set('sample_severity', opts.severity);
      if (qualitySince) next.set('sample_since', qualitySince);
      if (qualityUntil) next.set('sample_until', qualityUntil);
    });
  };

  const openFailureDrawer = (kind: 'job' | 'publication', reason = '') => {
    updateParams((next) => {
      for (const k of [...next.keys()]) {
        if (k.startsWith('sample_') || k.startsWith('failure_')) next.delete(k);
      }
      next.set('failure_open', '1');
      if (kind === 'publication') next.set('failure_kind', 'publication');
      if (reason) next.set('failure_reason', reason);
      if (qualitySince) next.set('failure_since', qualitySince);
      if (qualityUntil) next.set('failure_until', qualityUntil);
    });
  };

  const pieSegments = (() => {
    const items = dashboard?.failures ?? [];
    if (items.length === 0 || failureCount <= 0) return [];
    let start = 0;
    return items.map((item, idx) => {
      const from = start;
      start += (item.count / failureCount) * 100;
      const color = PIE_COLORS[idx % PIE_COLORS.length] ?? '#3081f7';
      return { ...item, color, stop: `${color} ${from}% ${start}%` };
    });
  })();

  const selectedRepoName = (repositories.data ?? []).find(
    (item) => String(item.id) === sampleRepo,
  )?.name;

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
            onChange={(event) => {
              const value = event.target.value;
              updateParams((next) => {
                for (const k of [...next.keys()]) {
                  if (k.startsWith('sample_') || k.startsWith('failure_')) {
                    next.delete(k);
                  }
                }
                if (value) next.set('repository_id', value);
                else next.delete('repository_id');
              });
            }}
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
                onClick={() => {
                  updateParams((next) => {
                    for (const k of [...next.keys()]) {
                      if (k.startsWith('sample_') || k.startsWith('failure_')) {
                        next.delete(k);
                      }
                    }
                    next.set('days', String(option));
                  });
                }}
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

      {/* 首次接入 3 步引导卡 */}
      {needsOnboarding ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3 步完成首次接入</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-3">
            <div className="space-y-2 rounded-lg border border-border bg-bg p-3 text-xs">
              <div className="flex items-center gap-2">
                <Badge>1</Badge>
                <strong className="text-sm">配置评审模型</strong>
                <Badge variant={hasReadyModel ? 'success' : 'secondary'}>
                  {hasReadyModel ? '已就绪' : '待配置'}
                </Badge>
              </div>
              <p className="text-muted">
                添加百炼、OpenAI 或 Anthropic API
                Key，首个完整模型保存后自动设为全局默认。
              </p>
              <Button asChild size="sm" variant="outline">
                <Link href="/settings?tab=model">
                  {hasReadyModel ? '管理模型' : '去配置模型'}
                </Link>
              </Button>
            </div>
            <div className="space-y-2 rounded-lg border border-border bg-bg p-3 text-xs">
              <div className="flex items-center gap-2">
                <Badge>2</Badge>
                <strong className="text-sm">接入 GitLab 仓库</strong>
                <Badge variant="secondary">待完成</Badge>
              </div>
              <p className="text-muted">
                填写仓库地址与 GitLab Token，自动识别分支并默认开启合并前 MR
                评审。
              </p>
              <Button asChild size="sm" variant="outline">
                <Link href="/repositories">添加第一个仓库</Link>
              </Button>
            </div>
            <div className="space-y-2 rounded-lg border border-border bg-bg p-3 text-xs">
              <div className="flex items-center gap-2">
                <Badge variant="secondary">3</Badge>
                <strong className="text-sm">配置 Webhook 并试跑</strong>
                <Badge variant="secondary">待验证</Badge>
              </div>
              <p className="text-muted">
                将回调地址与 Secret 填入 GitLab Webhook，提交或更新 MR
                后在「评审任务」查看结果。
              </p>
              <Button asChild size="sm" variant="outline">
                <Link href="/jobs">查看评审任务</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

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
              href="/jobs?view=active"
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

      {/* 5 项核心比率 + 失败任务横幅 + 双维切换 */}
      {dashboard ? (
        <div className="space-y-4">
          <section
            aria-label="项目核心指标"
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
          >
            {DASHBOARD_METRICS.map(({ key, label, basis }) => {
              const ratio = dashboard.current[key];
              const prior = dashboard.previous[key];
              const delta = formatDelta(ratio, prior);
              const isOpen = openMetricKey === key;
              const pubCounts = dashboard.publication_counts as
                | Record<string, number>
                | undefined;
              return (
                <Card className="relative" key={key}>
                  <CardHeader className="pb-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-medium text-muted">
                        {label}
                      </span>
                      <button
                        aria-expanded={isOpen}
                        aria-label={`查看${label}口径与明细`}
                        className="rounded p-0.5 text-muted hover:bg-secondary hover:text-foreground"
                        onClick={() =>
                          setOpenMetricKey((cur) => (cur === key ? null : key))
                        }
                        type="button"
                      >
                        <Info className="size-3.5" />
                      </button>
                    </div>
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
                    {key === 'publication' && failedPubCount > 0 ? (
                      <button
                        className="text-left font-medium text-danger hover:underline"
                        onClick={() => openFailureDrawer('publication')}
                        type="button"
                      >
                        发布失败 {failedPubCount} 条 ›
                      </button>
                    ) : null}
                    {isOpen ? (
                      <div className="mt-2 space-y-1 rounded-lg border border-border bg-secondary/25 p-2 text-[11px] text-muted">
                        <p className="text-foreground">{basis}</p>
                        <p>
                          上期：{prior.numerator} / {prior.denominator}（
                          {formatPercent(prior)}）
                        </p>
                        {key === 'publication' && pubCounts ? (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {Object.entries(pubCounts).map(([st, cnt]) => (
                              <span
                                className="rounded bg-surface px-1.5 py-0.5 text-foreground"
                                key={st}
                              >
                                {PUB_STATE_LABELS[st] ?? st} {cnt}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              );
            })}
          </section>

          {failureCount > 0 ? (
            <button
              className="flex w-full items-center justify-between rounded-lg border border-danger/30 bg-danger/5 px-4 py-3 text-left text-sm transition hover:bg-danger/10"
              onClick={() => openFailureDrawer('job')}
              type="button"
            >
              <strong className="text-danger">
                {failureCount.toLocaleString('zh-CN')} 个评审任务失败
              </strong>
              <span className="text-xs font-medium text-danger">
                查看异常任务 ›
              </span>
            </button>
          ) : null}

          <fieldset
            aria-label="总览分析维度"
            className="inline-flex rounded-lg border border-border bg-surface p-0.5"
          >
            <button
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                panelView === 'quality'
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted hover:text-foreground',
              )}
              onClick={() =>
                updateParams((next) => {
                  next.delete('panel');
                })
              }
              type="button"
            >
              质量与反馈
            </button>
            <button
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                panelView === 'efficiency'
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted hover:text-foreground',
              )}
              onClick={() =>
                updateParams((next) => {
                  next.set('panel', 'efficiency');
                })
              }
              type="button"
            >
              效率与覆盖
            </button>
          </fieldset>
        </div>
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
          {/* 维度 A：质量与反馈 */}
          {panelView === 'quality' ? (
            <>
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
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        onClick={() => openSampleDrawer({})}
                        size="sm"
                        variant="outline"
                      >
                        查看全部 {qualityCounts.total} 条样本
                      </Button>
                      <Button
                        onClick={() => setShowTrendTable((prev) => !prev)}
                        size="sm"
                        variant="outline"
                      >
                        {showTrendTable ? '收起反馈数据' : '查看反馈数据'}
                      </Button>
                      <Button
                        onClick={() => setShowMethodology((prev) => !prev)}
                        size="sm"
                        variant="ghost"
                      >
                        {showMethodology ? '收起口径' : '反馈统计口径'}
                      </Button>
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
                          <button
                            className="rounded-lg border border-border bg-bg p-3 text-left transition hover:border-accent/50"
                            key={series.key}
                            onClick={() =>
                              openSampleDrawer({ feedback: series.key })
                            }
                            type="button"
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
                              <span className="text-xs text-muted">
                                占 {share}
                              </span>
                            </div>
                          </button>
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
                            <TableHead className="text-right">
                              暂不处理
                            </TableHead>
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

                    {showMethodology ? (
                      <div className="space-y-1 rounded-lg border border-border bg-bg p-3 text-xs text-muted">
                        <p>
                          占比以当前筛选范围内全部 {qualityCounts.total}{' '}
                          条有效发现为分母（含未评价），四舍五入保留 1 位小数。
                        </p>
                        <p>
                          已采纳、误报和暂不处理均表示已处理，撤销后回到未评价；暂不处理不参与有效评价及误报占比分母。
                        </p>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              ) : null}

              {sortedComparison.length > 0 || pendingSeverity !== undefined ? (
                <div className="grid gap-4 lg:grid-cols-2">
                  <Card className="lg:col-span-2">
                    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                      <CardTitle className="text-base">
                        {repositoryId ? '按发现类别查看' : '按项目查看'}
                      </CardTitle>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="排序方式"
                          className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                          onChange={(e) => {
                            setProjectSortBy(
                              e.target.value as
                                | 'unmarked'
                                | 'total'
                                | 'false_positive',
                            );
                            setProjectPage(1);
                          }}
                          value={projectSortBy}
                        >
                          <option value="unmarked">按待反馈降序</option>
                          <option value="total">按有效发现降序</option>
                          <option value="false_positive">按误报数降序</option>
                        </select>
                        <Link
                          className="text-xs text-accent hover:underline"
                          href={
                            repositoryId
                              ? `/jobs?repository_id=${encodeURIComponent(repositoryId)}`
                              : '/jobs'
                          }
                        >
                          查看评审任务
                        </Link>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {sortedComparison.length === 0 ? (
                        <p className="text-sm text-muted">本期暂无有效发现。</p>
                      ) : (
                        <>
                          <div className="overflow-x-auto">
                            <Table>
                              <TableHeader>
                                <TableRow>
                                  <TableHead>
                                    {repositoryId ? '类别' : '项目'}
                                  </TableHead>
                                  <TableHead className="text-right">
                                    有效发现
                                  </TableHead>
                                  <TableHead className="text-right">
                                    已采纳
                                  </TableHead>
                                  <TableHead className="text-right">
                                    误报
                                  </TableHead>
                                  <TableHead className="text-right">
                                    待反馈
                                  </TableHead>
                                  <TableHead className="text-right">
                                    处理率
                                  </TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {pagedComparison.map((row) => {
                                  const rate =
                                    row.total > 0
                                      ? Math.round(
                                          ((row.total - row.unmarked) /
                                            row.total) *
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
                                              updateParams((next) => {
                                                next.set(
                                                  'repository_id',
                                                  String(row.projectId),
                                                );
                                              })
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
                                      <TableCell className="text-right text-success">
                                        {row.helpful}
                                      </TableCell>
                                      <TableCell className="text-right text-danger">
                                        {row.false_positive}
                                      </TableCell>
                                      <TableCell className="text-right">
                                        {row.unmarked > 0 ? (
                                          <button
                                            className="font-medium text-warning hover:underline"
                                            onClick={() =>
                                              openSampleDrawer({
                                                feedback: 'unmarked',
                                                ...(row.projectId === undefined
                                                  ? {}
                                                  : {
                                                      repositoryId:
                                                        row.projectId,
                                                    }),
                                                ...(row.category === undefined
                                                  ? {}
                                                  : { category: row.category }),
                                              })
                                            }
                                            type="button"
                                          >
                                            {row.unmarked}
                                          </button>
                                        ) : (
                                          0
                                        )}
                                      </TableCell>
                                      <TableCell className="text-right text-xs">
                                        {rate === null ? '—' : `${rate}%`}
                                      </TableCell>
                                    </TableRow>
                                  );
                                })}
                              </TableBody>
                            </Table>
                          </div>

                          {projectTotalPages > 1 ? (
                            <div className="flex items-center justify-end gap-2 text-xs text-muted">
                              <span>
                                第 {safeProjectPage} / {projectTotalPages} 页
                              </span>
                              <Button
                                disabled={safeProjectPage <= 1}
                                onClick={() =>
                                  setProjectPage((p) => Math.max(1, p - 1))
                                }
                                size="sm"
                                variant="outline"
                              >
                                上一页
                              </Button>
                              <Button
                                disabled={safeProjectPage >= projectTotalPages}
                                onClick={() =>
                                  setProjectPage((p) =>
                                    Math.min(projectTotalPages, p + 1),
                                  )
                                }
                                size="sm"
                                variant="outline"
                              >
                                下一页
                              </Button>
                            </div>
                          ) : null}
                        </>
                      )}
                    </CardContent>
                  </Card>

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
                                <button
                                  className="hover:text-accent hover:underline"
                                  onClick={() =>
                                    openSampleDrawer({
                                      feedback: 'unmarked',
                                      severity: level.key,
                                    })
                                  }
                                  type="button"
                                >
                                  {level.label}
                                </button>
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
                </div>
              ) : null}

              {/* 可折叠「问题诊断」（8 列优化方向表：按类别/按项目） */}
              {sortedComparison.length > 0 ? (
                <Card>
                  <CardHeader className="pb-2">
                    <button
                      className="flex w-full items-center justify-between text-left"
                      onClick={() => setShowDiagnosis((v) => !v)}
                      type="button"
                    >
                      <CardTitle className="text-base">
                        问题诊断与优化方向（按{repositoryId ? '类别' : '项目'}）
                      </CardTitle>
                      <ChevronDown
                        className={`size-4 text-muted transition-transform ${showDiagnosis ? 'rotate-180' : ''}`}
                      />
                    </button>
                  </CardHeader>
                  {showDiagnosis ? (
                    <CardContent className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>
                              {repositoryId ? '类别' : '项目'}
                            </TableHead>
                            <TableHead className="text-right">
                              有效发现
                            </TableHead>
                            <TableHead className="text-right">已采纳</TableHead>
                            <TableHead className="text-right">误报</TableHead>
                            <TableHead className="text-right">
                              暂不处理
                            </TableHead>
                            <TableHead className="text-right">待反馈</TableHead>
                            <TableHead className="text-right">有效率</TableHead>
                            <TableHead className="text-right">误报率</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {sortedComparison.map((row) => {
                            const judged = row.helpful + row.false_positive;
                            const helpfulPct =
                              judged > 0
                                ? `${((row.helpful / judged) * 100).toFixed(1)}%`
                                : '—';
                            const fpPct =
                              judged > 0
                                ? `${((row.false_positive / judged) * 100).toFixed(1)}%`
                                : '—';
                            return (
                              <TableRow key={`diag-${row.key}`}>
                                <TableCell className="font-medium text-xs">
                                  {row.label}
                                </TableCell>
                                <TableCell className="text-right text-xs">
                                  {row.total}
                                </TableCell>
                                <TableCell className="text-right text-xs text-success">
                                  {row.helpful}
                                </TableCell>
                                <TableCell className="text-right text-xs text-danger">
                                  {row.false_positive}
                                </TableCell>
                                <TableCell className="text-right text-xs text-muted">
                                  {row.ignored}
                                </TableCell>
                                <TableCell className="text-right text-xs text-warning">
                                  {row.unmarked}
                                </TableCell>
                                <TableCell className="text-right text-xs">
                                  {helpfulPct}
                                </TableCell>
                                <TableCell className="text-right text-xs">
                                  {fpPct}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </CardContent>
                  ) : null}
                </Card>
              ) : null}
            </>
          ) : (
            /* 维度 B：效率与覆盖（双轴趋势图 + 文件覆盖 + 阶段耗时 + 失败原因饼图） */
            <div className="space-y-4">
              {runTrend.length > 0 ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      评审运行趋势（入队 / 完成 / 发现 / Token 消耗）
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex flex-wrap gap-4 text-xs text-muted">
                      <span className="inline-flex items-center gap-1.5">
                        <i className="inline-block size-2.5 rounded-sm bg-[#3081f7]" />
                        入队任务
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <i className="inline-block size-2.5 rounded-sm bg-[#804bd1]" />
                        完成评审
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <i className="inline-block size-2.5 rounded-sm bg-[#5eb834]" />
                        有效发现
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <i className="inline-block h-0.5 w-3 bg-[#d97928]" />
                        Token 消耗（右轴）
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted">
                      <span>左轴上限：{runLeftMax} 次</span>
                      <span>
                        右轴上限：{runRightMax.toLocaleString('zh-CN')} Token
                      </span>
                    </div>
                    <div className="relative overflow-x-auto">
                      <div
                        className="relative flex h-44 items-end gap-2 border-b border-border px-2 pt-3 pb-1"
                        style={{
                          minWidth: `${Math.max(420, runTrend.length * 46)}px`,
                        }}
                      >
                        <svg
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-2 top-3 bottom-6 h-32 w-[calc(100%-1rem)]"
                          preserveAspectRatio="none"
                          viewBox="0 0 1000 100"
                        >
                          <polyline
                            fill="none"
                            points={runTrend
                              .map(
                                (r, idx) =>
                                  `${((idx + 0.5) / runTrend.length) * 1000},${100 - (r.findings / runLeftMax) * 100}`,
                              )
                              .join(' ')}
                            stroke="#5eb834"
                            strokeWidth="2"
                          />
                          <polyline
                            fill="none"
                            points={runTrend
                              .map(
                                (r, idx) =>
                                  `${((idx + 0.5) / runTrend.length) * 1000},${100 - (r.tokens / runRightMax) * 100}`,
                              )
                              .join(' ')}
                            stroke="#d97928"
                            strokeDasharray="6 4"
                            strokeWidth="2"
                          />
                        </svg>
                        {runTrend.map((r) => (
                          <div
                            className="flex flex-1 flex-col items-center gap-1"
                            key={r.day}
                            title={`${r.day}: 入队 ${r.queued} / 完成 ${r.completed} / 发现 ${r.findings} / Token ${r.tokens.toLocaleString('zh-CN')}`}
                          >
                            <div className="flex h-32 w-full items-end justify-center gap-1">
                              <span
                                className="w-2.5 rounded-t-sm bg-[#3081f7]"
                                style={{
                                  height: `${r.queued > 0 ? Math.max(6, Math.round((r.queued / runLeftMax) * 100)) : 0}%`,
                                }}
                              />
                              <span
                                className="w-2.5 rounded-t-sm bg-[#804bd1]"
                                style={{
                                  height: `${r.completed > 0 ? Math.max(6, Math.round((r.completed / runLeftMax) * 100)) : 0}%`,
                                }}
                              />
                            </div>
                            <span className="font-mono text-[10px] text-muted">
                              {r.day.slice(5)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ) : null}

              <div className="grid gap-4 lg:grid-cols-2">
                {dashboard?.coverage ? (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">文件评审覆盖</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {(() => {
                        const { covered, pending, waived, unknown_jobs } =
                          dashboard.coverage;
                        const total = Math.max(1, covered + pending + waived);
                        return (
                          <>
                            <div className="text-2xl font-bold">
                              {formatPercent(dashboard.current.coverage)}
                            </div>
                            {[
                              {
                                label: '已覆盖',
                                count: covered,
                                color: 'bg-success',
                              },
                              {
                                label: '待补审',
                                count: pending,
                                color: 'bg-warning',
                              },
                              {
                                label: '已豁免',
                                count: waived,
                                color: 'bg-muted/50',
                              },
                            ].map((item) => (
                              <div className="space-y-1" key={item.label}>
                                <div className="flex justify-between text-xs">
                                  <span>{item.label}</span>
                                  <strong>{item.count}</strong>
                                </div>
                                <div className="h-2 overflow-hidden rounded-full bg-bg">
                                  <div
                                    className={cn(
                                      'h-full rounded-full',
                                      item.color,
                                    )}
                                    style={{
                                      width: `${item.count > 0 ? Math.max(4, Math.round((item.count / total) * 100)) : 0}%`,
                                    }}
                                  />
                                </div>
                              </div>
                            ))}
                            {unknown_jobs > 0 ? (
                              <p className="text-xs text-muted">
                                {unknown_jobs} 个任务缺少可核对的文件覆盖记录。
                              </p>
                            ) : null}
                          </>
                        );
                      })()}
                    </CardContent>
                  </Card>
                ) : null}

                {dashboard && dashboard.timings.length > 0 ? (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">处理时长分布</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {dashboard.timings.map((row) => {
                        const p50Pct =
                          row.p50 != null
                            ? Math.min(
                                100,
                                Math.max(
                                  4,
                                  Math.round((row.p50 / maxTimingP90) * 100),
                                ),
                              )
                            : 0;
                        const p90Pct =
                          row.p90 != null
                            ? Math.min(
                                100,
                                Math.max(
                                  4,
                                  Math.round((row.p90 / maxTimingP90) * 100),
                                ),
                              )
                            : 0;
                        return (
                          <div className="space-y-1 text-xs" key={row.key}>
                            <div className="flex items-center justify-between">
                              <span className="font-medium text-foreground">
                                {TIMING_LABELS[row.key] ?? row.key}
                                <span className="ml-1.5 font-normal text-muted">
                                  （{row.samples} 样本）
                                </span>
                              </span>
                              <span className="text-muted">
                                P50{' '}
                                <strong className="text-foreground">
                                  {formatDuration(row.p50)}
                                </strong>{' '}
                                · P90{' '}
                                <strong className="text-foreground">
                                  {formatDuration(row.p90)}
                                </strong>
                              </span>
                            </div>
                            <div className="relative h-2.5 overflow-hidden rounded-full bg-secondary">
                              <div
                                className="absolute inset-y-0 left-0 rounded-full bg-accent/30"
                                style={{ width: `${p90Pct}%` }}
                              />
                              <div
                                className="absolute inset-y-0 left-0 rounded-full bg-accent"
                                style={{ width: `${p50Pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </CardContent>
                  </Card>
                ) : null}
              </div>

              {pieSegments.length > 0 ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">评审失败原因</CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-wrap items-center gap-6">
                    <div
                      aria-hidden="true"
                      className="size-32 shrink-0 rounded-full"
                      style={{
                        background: `conic-gradient(${pieSegments.map((s) => s.stop).join(',')})`,
                      }}
                    />
                    <ul className="flex-1 space-y-1.5 text-xs">
                      {pieSegments.map((seg) => (
                        <li key={seg.key}>
                          <button
                            className="flex w-full items-center justify-between rounded px-2 py-1 hover:bg-bg"
                            onClick={() => openFailureDrawer('job', seg.key)}
                            type="button"
                          >
                            <span className="inline-flex items-center gap-2">
                              <i
                                className="inline-block size-2.5 rounded-sm"
                                style={{ backgroundColor: seg.color }}
                              />
                              <span>{seg.label}</span>
                            </span>
                            <strong>{seg.count} ›</strong>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              ) : null}
            </div>
          )}
        </>
      )}

      {/* 按需查询抽屉：质量样本 & 失败明细 */}
      <QualitySamplesSheet
        categories={(quality?.categories ?? []).map((item) => item.name)}
        category={sampleCategory}
        days={days}
        feedback={sampleFeedback}
        onClear={() =>
          updateParams((next) => {
            for (const k of [
              'sample_feedback',
              'sample_category',
              'sample_severity',
              'sample_repository',
              'sample_page',
            ]) {
              next.delete(k);
            }
          })
        }
        onClose={() =>
          updateParams((next) => {
            for (const k of [...next.keys()]) {
              if (k.startsWith('sample_')) next.delete(k);
            }
          })
        }
        onFilterChange={(key, value) =>
          updateParams((next) => {
            if (key !== 'sample_page') next.delete('sample_page');
            if (value) next.set(key, value);
            else next.delete(key);
          })
        }
        open={sampleOpen}
        page={samplePage}
        repositoryId={sampleRepo}
        {...(selectedRepoName === undefined
          ? {}
          : { repositoryName: selectedRepoName })}
        severity={sampleSeverity}
        since={searchParams.get('sample_since') ?? qualitySince}
        until={searchParams.get('sample_until') ?? qualityUntil}
      />

      <FailuresDetailSheet
        kind={failureKind}
        onClose={() =>
          updateParams((next) => {
            for (const k of [...next.keys()]) {
              if (k.startsWith('failure_')) next.delete(k);
            }
          })
        }
        onPageChange={(nextPage) =>
          updateParams((next) => {
            next.set('failure_page', String(nextPage));
          })
        }
        open={failureOpen}
        page={failurePage}
        reason={failureReason}
        repositoryId={repositoryId}
        since={searchParams.get('failure_since') ?? qualitySince}
        title={
          failureKind === 'publication'
            ? '评论发布失败'
            : ((dashboard?.failures ?? []).find((f) => f.key === failureReason)
                ?.label ?? '失败评审任务')
        }
        until={searchParams.get('failure_until') ?? qualityUntil}
      />
    </div>
  );
}
