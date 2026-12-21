'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronDown, Info, RefreshCw } from 'lucide-react';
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
import { IconAction } from '@/components/ui/icon-action';
import { SegmentedNav } from '@/components/ui/segmented-nav';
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
import { FEEDBACK_SERIES, FeedbackTrend } from './feedback-trend';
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
  return `${((100 * ratio.numerator) / ratio.denominator).toFixed(1)}%`;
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
  pending: '待发送',
  sending: '发送中',
  failed: '发布失败',
  skipped: '已跳过',
  unlinked: '无关联发布记录',
};

/** 项目总览支持质量与效率切换、URL 深链和明细下钻。 */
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
  const [showMethodology, setShowMethodology] = useState(false);
  const [openMetricKey, setOpenMetricKey] = useState<string | null>(null);
  const [showDiagnosis, setShowDiagnosis] = useState(false);
  const [diagnosisMode, setDiagnosisMode] = useState<'category' | 'project'>(
    'category',
  );
  const [diagnosisPage, setDiagnosisPage] = useState(1);
  const [projectSort, setProjectSort] = useState<{
    field: (typeof FEEDBACK_SERIES)[number]['key'] | 'total';
    ascending: boolean;
  }>({ field: 'unmarked', ascending: false });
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
      ].filter((item) => item.count > 0)
    : [];

  const workerStopped = health.data?.worker === 'stopped';
  const runtimeWarning = workerStopped || runtimeAlerts.length > 0;

  const dashboard = effectiveness.data?.dashboard;
  const quality = effectiveness.data?.quality;
  const qualityCounts = quality?.summary;
  const processedCount = qualityCounts
    ? qualityCounts.total - qualityCounts.unmarked
    : 0;
  const processedShare = qualityCounts?.total
    ? (processedCount / qualityCounts.total) * 100
    : 0;
  const projectColumns = [
    { key: 'unmarked', label: '未反馈', barClass: 'bg-accent' },
    ...FEEDBACK_SERIES.filter((series) => series.key !== 'unmarked'),
    { key: 'total', label: '合计', barClass: '' },
  ] as const;
  const qualitySince = typeof quality?.since === 'string' ? quality.since : '';
  const qualityUntil = typeof quality?.until === 'string' ? quality.until : '';

  const failureCount = (dashboard?.failures ?? []).reduce(
    (sum, item) => sum + item.count,
    0,
  );
  const failedPubCount = dashboard?.publication_counts?.failed ?? 0;

  const trendRows = quality?.trend ?? [];
  const runTrend = dashboard?.trend ?? [];
  const runLeftMax = Math.max(
    1,
    ...runTrend.map((r) => Math.max(r.queued, r.completed, r.findings)),
  );
  const runRightMax = Math.max(250_000, ...runTrend.map((r) => r.tokens));

  const projectRows = (quality?.projects ?? []).map((item) => ({
    key: String(item.id),
    label: item.name,
    total: item.total,
    helpful: item.helpful,
    false_positive: item.false_positive,
    ignored: item.ignored,
    unmarked: item.unmarked,
    projectId: item.id,
  }));

  const sortedProjects = [...projectRows].sort(
    (a, b) =>
      (a[projectSort.field] - b[projectSort.field]) *
        (projectSort.ascending ? 1 : -1) || b.total - a.total,
  );
  const projectPageSize = 10;
  const projectTotalPages = Math.max(
    1,
    Math.ceil(sortedProjects.length / projectPageSize),
  );
  const safeProjectPage = Math.min(projectPage, projectTotalPages);
  const pagedProjects = sortedProjects.slice(
    (safeProjectPage - 1) * projectPageSize,
    safeProjectPage * projectPageSize,
  );

  const diagnosisRows =
    diagnosisMode === 'category'
      ? (quality?.categories ?? []).map((item) => ({
          key: item.name,
          label: item.name,
          total: item.total,
          helpful: item.helpful,
          false_positive: item.false_positive,
          ignored: item.ignored,
          unmarked: item.unmarked,
        }))
      : projectRows;
  const diagnosisPageSize = 5;
  const diagnosisTotalPages = Math.max(
    1,
    Math.ceil(diagnosisRows.length / diagnosisPageSize),
  );
  const safeDiagnosisPage = Math.min(diagnosisPage, diagnosisTotalPages);
  const pagedDiagnosis = diagnosisRows.slice(
    (safeDiagnosisPage - 1) * diagnosisPageSize,
    safeDiagnosisPage * diagnosisPageSize,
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
    <div className="space-y-3 sm:space-y-5">
      {/* 顶部标题 + 项目/时间筛选 + 刷新 */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <h1 className="text-2xl font-bold tracking-tight">项目总览</h1>
        <section
          aria-label="总览筛选"
          className="grid w-full grid-cols-[minmax(0,1fr)_auto_44px] items-center gap-1 sm:flex sm:w-auto sm:gap-2"
        >
          <select
            aria-label="项目筛选"
            className="h-11 min-w-0 rounded-md sm:min-w-44 border border-input bg-surface px-3 text-sm text-foreground outline-none focus:border-accent"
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
            className="inline-flex rounded-md border border-border bg-surface p-1"
          >
            {DAY_OPTIONS.map((option) => (
              <button
                className={cn(
                  'whitespace-nowrap rounded px-1 py-2 text-xs font-medium transition-colors sm:px-2.5 sm:text-sm',
                  days === option
                    ? 'bg-accent/10 text-accent'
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

          <IconAction
            disabled={isRefreshing}
            hint="刷新概览"
            icon={
              <RefreshCw
                className={cn('size-4', isRefreshing && 'animate-spin')}
              />
            }
            label="刷新概览"
            onClick={() => void handleRefresh()}
          />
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

      <section
        aria-label="全平台运行摘要"
        className={cn(
          'flex min-h-12 flex-wrap items-center gap-3 rounded-lg border px-4 py-2 text-sm',
          runtimeWarning
            ? 'border-[#fde68a] bg-[#fffbeb] text-[#92400e]'
            : 'border-border bg-surface text-foreground',
        )}
      >
        <div className="flex items-center gap-2">
          {runtimeWarning ? (
            <AlertTriangle
              aria-hidden="true"
              className="size-[15px] shrink-0 text-[#d97706]"
            />
          ) : null}
          <span
            className={cn(
              'text-xs font-medium',
              runtimeWarning ? 'text-[#92400e]' : 'text-muted',
            )}
          >
            全平台 · <strong className="font-semibold">Worker</strong>
          </span>
          {runtimeWarning ? (
            <span className="text-xs font-semibold text-[#92400e]">
              {health.data?.worker === 'running'
                ? '运行中'
                : workerStopped
                  ? '未运行'
                  : (health.data?.worker ?? '检测中')}
            </span>
          ) : (
            <Badge
              variant={
                health.data?.worker === 'running' ? 'success' : 'secondary'
              }
            >
              {health.data?.worker === 'running'
                ? '运行中'
                : (health.data?.worker ?? '检测中')}
            </Badge>
          )}
          {workerStopped && !session.canEdit ? (
            <span className="text-xs text-[#92400e]">· 请联系管理员检查</span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:border-l sm:border-black/10 sm:pl-3.5">
          {overview.data?.activity ? (
            <Link
              className="text-accent-text hover:underline"
              href="/jobs?view=active"
            >
              排队 {overview.data.activity.queued} · 运行中{' '}
              {overview.data.activity.running}
            </Link>
          ) : (
            <span className="text-muted">活动任务汇总暂不可用</span>
          )}
          {runtimeAlerts.map((item) => (
            <Link
              className="font-medium text-accent-text hover:underline sm:border-l sm:border-black/10 sm:pl-3.5"
              href={item.href}
              key={item.label}
            >
              {item.label} {item.count}
            </Link>
          ))}
          {health.isError ||
          (health.data?.status && health.data.status !== 'ok') ? (
            <span className="text-danger">API 异常</span>
          ) : null}
        </div>
        {workerStopped && session.canEdit ? (
          <Link
            className="ml-auto text-xs font-medium text-accent-text hover:underline"
            href="/operations?tab=runtime"
          >
            查看运行监控 →
          </Link>
        ) : null}
      </section>

      {/* 失败任务横幅 + 5 项核心比率 + 双维下划线切换 */}
      {dashboard ? (
        <div className="space-y-4">
          {failureCount > 0 ? (
            <button
              className="flex w-full items-center justify-between rounded-lg border border-danger-border bg-danger-soft px-4 py-3 text-left text-sm transition hover:opacity-90"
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

          <section
            aria-label="项目核心指标"
            className="grid grid-cols-6 gap-px overflow-hidden rounded-xl border border-card-border bg-card-border lg:grid-cols-5"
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
                <div
                  className={cn(
                    'relative col-span-2 bg-surface px-2.5 py-2.5 lg:col-span-1 lg:px-5 lg:py-[18px]',
                    (key === 'feedback' || key === 'coverage') &&
                      'col-span-3 lg:col-span-1',
                  )}
                  key={key}
                >
                  <div className="space-y-0.5 pb-1">
                    <div className="flex items-center gap-[5px] text-xs text-muted sm:text-sm">
                      <span>{label}</span>
                      <Info
                        aria-hidden="true"
                        className="size-[13px] shrink-0 text-[#b0b6bf]"
                      />
                    </div>
                    <button
                      aria-expanded={isOpen}
                      aria-label={`查看${label}口径与明细`}
                      className="rounded text-left text-2xl font-bold tracking-tight tabular-nums hover:text-accent sm:text-3xl"
                      onClick={() =>
                        setOpenMetricKey((cur) => (cur === key ? null : key))
                      }
                      type="button"
                    >
                      {formatPercent(ratio)}
                    </button>
                  </div>
                  <div className="space-y-1 text-xs">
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
                      <div className="mt-2 space-y-1 rounded-lg border border-border bg-surface-subtle p-2 text-[11px] text-muted">
                        <p className="text-foreground">{basis}</p>
                        <p>
                          本期 {ratio.numerator} / {ratio.denominator}
                        </p>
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
                  </div>
                </div>
              );
            })}
          </section>

          <div
            aria-label="总览分析维度"
            className="flex items-center gap-6 border-b border-[#eaecef]"
            role="tablist"
          >
            <button
              aria-selected={panelView === 'quality'}
              className={cn(
                '-mb-px border-b-2 pb-2.5 text-sm transition-colors',
                panelView === 'quality'
                  ? 'border-accent font-semibold text-accent'
                  : 'border-transparent font-medium text-muted hover:text-foreground',
              )}
              onClick={() =>
                updateParams((next) => {
                  next.delete('panel');
                })
              }
              role="tab"
              type="button"
            >
              质量与反馈
            </button>
            <button
              aria-selected={panelView === 'efficiency'}
              className={cn(
                '-mb-px border-b-2 pb-2.5 text-sm transition-colors',
                panelView === 'efficiency'
                  ? 'border-accent font-semibold text-accent'
                  : 'border-transparent font-medium text-muted hover:text-foreground',
              )}
              onClick={() =>
                updateParams((next) => {
                  next.set('panel', 'efficiency');
                })
              }
              role="tab"
              type="button"
            >
              效率与覆盖
            </button>
          </div>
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
                <div className="grid gap-4 lg:grid-cols-2">
                  <Card className="min-w-0 rounded-xl border-card-border p-0">
                    <CardHeader className="flex flex-row items-center justify-between border-b border-border px-5 py-3.5">
                      <CardTitle className="text-base">评审反馈</CardTitle>
                    </CardHeader>
                    <CardContent className="grid grid-cols-[minmax(6rem,2fr)_3fr] items-center gap-4 px-4 py-5 sm:grid-cols-[minmax(9rem,2fr)_3fr] sm:px-5">
                      <div
                        className="mx-auto grid aspect-square w-full max-w-[146px] place-items-center rounded-full p-[10%]"
                        style={{
                          background: `conic-gradient(#247357 ${processedShare}%, #cfe3fb 0)`,
                        }}
                      >
                        <div className="grid size-full content-center rounded-full bg-surface text-center">
                          <strong className="text-sm tabular-nums sm:text-xl">
                            {processedCount} / {qualityCounts.total}
                          </strong>
                          <span className="text-xs text-muted">已处理</span>
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        {projectColumns
                          .filter((column) => column.key !== 'total')
                          .map((series) => {
                            const count = qualityCounts[series.key];
                            const share =
                              count > 0 && qualityCounts.total
                                ? `${((count / qualityCounts.total) * 100).toFixed(1)}%`
                                : '';
                            if (series.key === 'unmarked') {
                              return count > 0 ? (
                                <button
                                  className="flex w-full items-center gap-2 rounded px-1.5 py-1.5 text-left text-sm hover:bg-surface-subtle"
                                  key={series.key}
                                  onClick={() =>
                                    openSampleDrawer({ feedback: 'unmarked' })
                                  }
                                  type="button"
                                >
                                  <span className="size-2 rounded-full bg-[#1677ff]" />
                                  <span>{series.label}</span>
                                  <strong className="ml-auto text-accent tabular-nums">
                                    {count.toLocaleString('zh-CN')} 条待反馈 ›
                                  </strong>
                                </button>
                              ) : (
                                <div
                                  className="flex w-full items-center gap-2 px-1.5 py-1.5 text-sm"
                                  key={series.key}
                                >
                                  <span className="size-2 rounded-full bg-[#1677ff]" />
                                  <span>{series.label}</span>
                                  <strong className="ml-auto tabular-nums">
                                    0
                                  </strong>
                                </div>
                              );
                            }
                            return (
                              <div
                                className="flex w-full items-center gap-2 px-1.5 py-1.5 text-sm"
                                key={series.key}
                              >
                                <span
                                  className={cn(
                                    'size-2 rounded-full',
                                    series.barClass,
                                  )}
                                />
                                <span>{series.label}</span>
                                <strong className="ml-auto tabular-nums">
                                  {count.toLocaleString('zh-CN')}
                                </strong>
                                {share ? (
                                  <span className="min-w-11 text-right text-xs text-muted tabular-nums">
                                    {share}
                                  </span>
                                ) : null}
                              </div>
                            );
                          })}
                      </div>
                    </CardContent>
                  </Card>
                  <Card className="min-w-0 rounded-xl border-card-border p-0">
                    <CardHeader className="border-b border-border px-5 py-3.5">
                      <CardTitle className="text-base">反馈趋势</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3 px-5 py-4">
                      <FeedbackTrend compact days={days} rows={trendRows} />

                      <button
                        aria-expanded={showMethodology}
                        className="flex items-center gap-2 py-1 text-sm hover:text-accent"
                        onClick={() => setShowMethodology((prev) => !prev)}
                        type="button"
                      >
                        <ChevronDown
                          className={cn(
                            'size-4',
                            !showMethodology && '-rotate-90',
                          )}
                        />
                        反馈统计口径
                      </button>
                      {showMethodology ? (
                        <div className="space-y-1 rounded-lg border border-border bg-bg p-3 text-xs text-muted">
                          <p>
                            占比以当前筛选范围内全部 {qualityCounts.total}{' '}
                            条有效发现为分母（含未评价），四舍五入保留 1
                            位小数。
                          </p>
                          <p>
                            已采纳、误报和暂不处理均表示已处理，撤销后回到未评价；暂不处理不参与有效评价及误报占比分母。
                          </p>
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                </div>
              ) : null}

              {sortedProjects.length > 0 || pendingSeverity !== undefined ? (
                <div className="grid gap-4 lg:grid-cols-2">
                  <Card className="min-w-0 rounded-xl border-card-border p-0 lg:col-span-2">
                    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5">
                      <CardTitle className="text-base">按项目查看</CardTitle>
                      <span className="text-xs text-muted">近 {days} 天</span>
                    </CardHeader>
                    <CardContent className="space-y-3 p-4">
                      {sortedProjects.length === 0 ? (
                        <p className="text-sm text-muted">本期暂无有效发现。</p>
                      ) : (
                        <>
                          <div className="overflow-x-auto">
                            <Table className="min-w-[600px] table-fixed">
                              <TableHeader>
                                <TableRow>
                                  <TableHead className="w-[26%] sm:w-[30%]">
                                    项目
                                  </TableHead>
                                  {projectColumns.map((column) => (
                                    <TableHead
                                      aria-sort={
                                        projectSort.field === column.key
                                          ? projectSort.ascending
                                            ? 'ascending'
                                            : 'descending'
                                          : undefined
                                      }
                                      className="w-[14%] text-right"
                                      key={column.key}
                                    >
                                      <button
                                        className="inline-flex items-center gap-1 hover:text-accent"
                                        onClick={() => {
                                          setProjectSort({
                                            field: column.key,
                                            ascending:
                                              projectSort.field ===
                                                column.key &&
                                              !projectSort.ascending,
                                          });
                                          setProjectPage(1);
                                        }}
                                        type="button"
                                      >
                                        {column.label}
                                        <ChevronDown
                                          aria-hidden="true"
                                          className={cn(
                                            'size-3',
                                            projectSort.field !== column.key &&
                                              'text-muted/60',
                                            projectSort.field === column.key &&
                                              projectSort.ascending &&
                                              'rotate-180',
                                          )}
                                        />
                                      </button>
                                    </TableHead>
                                  ))}
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {pagedProjects.map((row) => (
                                  <TableRow key={row.key}>
                                    <TableCell className="truncate font-medium">
                                      <button
                                        className="max-w-full truncate text-left text-accent hover:underline"
                                        onClick={() =>
                                          updateParams((next) => {
                                            next.set(
                                              'repository_id',
                                              String(row.projectId),
                                            );
                                          })
                                        }
                                        title={row.label}
                                        type="button"
                                      >
                                        {row.label}
                                      </button>
                                    </TableCell>
                                    {projectColumns.map((column) => (
                                      <TableCell
                                        className="text-right tabular-nums"
                                        key={column.key}
                                      >
                                        {column.key === 'unmarked' &&
                                        row.unmarked > 0 ? (
                                          <button
                                            className="font-medium text-accent hover:underline"
                                            onClick={() =>
                                              openSampleDrawer({
                                                feedback: 'unmarked',
                                                repositoryId: row.projectId,
                                              })
                                            }
                                            type="button"
                                          >
                                            {row.unmarked}
                                          </button>
                                        ) : (
                                          row[column.key]
                                        )}
                                      </TableCell>
                                    ))}
                                  </TableRow>
                                ))}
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
                    <Card className="rounded-xl border-card-border">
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
                                <strong className="tabular-nums">
                                  {count}
                                </strong>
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

              {/* 可折叠「问题诊断」（按类别 / 按项目，固定 7 列均分宽度） */}
              {(quality?.categories?.length ?? 0) > 0 ||
              sortedProjects.length > 0 ? (
                <Card className="rounded-xl border-card-border bg-surface p-4">
                  <CardHeader className={showDiagnosis ? 'pb-3' : 'pb-0'}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        aria-expanded={showDiagnosis}
                        className="flex items-center gap-2 text-left text-base font-semibold"
                        onClick={() => setShowDiagnosis((v) => !v)}
                        type="button"
                      >
                        <ChevronDown
                          className={cn(
                            'size-4 text-muted transition-transform',
                            !showDiagnosis && '-rotate-90',
                          )}
                        />
                        问题诊断
                      </button>
                      {showDiagnosis ? (
                        <SegmentedNav
                          ariaLabel="优化方向分组"
                          items={[
                            { value: 'category', label: '按类别' },
                            { value: 'project', label: '按项目' },
                          ]}
                          onChange={(next) => {
                            setDiagnosisMode(
                              next === 'project' ? 'project' : 'category',
                            );
                            setDiagnosisPage(1);
                          }}
                          size="sm"
                          value={diagnosisMode}
                        />
                      ) : null}
                    </div>
                  </CardHeader>
                  {showDiagnosis ? (
                    <CardContent className="space-y-3 overflow-x-auto">
                      <Table className="min-w-[640px] table-fixed">
                        <TableHeader>
                          <TableRow>
                            <TableHead className="w-[22%]">
                              {diagnosisMode === 'category' ? '类别' : '项目'}
                            </TableHead>
                            <TableHead className="w-[13%] text-right">
                              发现
                            </TableHead>
                            <TableHead className="w-[13%] text-right">
                              已采纳
                            </TableHead>
                            <TableHead className="w-[13%] text-right">
                              误报
                            </TableHead>
                            <TableHead className="w-[13%] text-right">
                              暂不处理
                            </TableHead>
                            <TableHead className="w-[13%] text-right">
                              未评价
                            </TableHead>
                            <TableHead className="w-[13%] text-right">
                              误报占比
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {pagedDiagnosis.map((row) => {
                            const judged = row.helpful + row.false_positive;
                            const fpPct =
                              judged >= 5
                                ? `${((row.false_positive / judged) * 100).toFixed(1)}%`
                                : '—';
                            return (
                              <TableRow key={`diag-${row.key}`}>
                                <TableCell
                                  className="truncate text-xs font-medium"
                                  title={row.label}
                                >
                                  {row.label}
                                </TableCell>
                                <TableCell className="text-right text-xs tabular-nums">
                                  {row.total}
                                </TableCell>
                                <TableCell className="text-right text-xs text-success tabular-nums">
                                  {row.helpful}
                                </TableCell>
                                <TableCell className="text-right text-xs text-danger tabular-nums">
                                  {row.false_positive}
                                </TableCell>
                                <TableCell className="text-right text-xs text-muted tabular-nums">
                                  {row.ignored}
                                </TableCell>
                                <TableCell className="text-right text-xs text-warning tabular-nums">
                                  {row.unmarked}
                                </TableCell>
                                <TableCell className="text-right text-xs tabular-nums">
                                  {fpPct}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                      {diagnosisTotalPages > 1 ? (
                        <div className="flex items-center justify-end gap-2 text-xs text-muted">
                          <span>
                            第 {safeDiagnosisPage} / {diagnosisTotalPages} 页
                          </span>
                          <Button
                            disabled={safeDiagnosisPage <= 1}
                            onClick={() =>
                              setDiagnosisPage((p) => Math.max(1, p - 1))
                            }
                            size="sm"
                            variant="outline"
                          >
                            上一页
                          </Button>
                          <Button
                            disabled={safeDiagnosisPage >= diagnosisTotalPages}
                            onClick={() =>
                              setDiagnosisPage((p) =>
                                Math.min(diagnosisTotalPages, p + 1),
                              )
                            }
                            size="sm"
                            variant="outline"
                          >
                            下一页
                          </Button>
                        </div>
                      ) : null}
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
