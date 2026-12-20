'use client';

import { useQuery } from '@tanstack/react-query';
import {
  Plus,
  RefreshCw,
  Search,
  RotateCcw,
  StopCircle,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { ReviewWorkbenchNav } from '@/components/layout/review-workbench-nav';
import { ListPagination } from '@/components/shared/list-pagination';
import { CommitAuthorSelect } from '@/components/shared/commit-author-select';
import { RowActionsMenu } from '@/components/shared/row-actions-menu';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useBatchRetryReviewJobs,
  useCancelReviewJob,
  useDeleteReviewJob,
  useRetryReviewJob,
} from '../api/mutations';
import {
  reviewJobsRepositoriesQuery,
  reviewJobsSearchQuery,
  type TaskSearchQueryParams,
} from '../api/queries';
import type { LegacyJobItem } from '../schema';
import { MrTriggerSheet } from './mr-trigger-sheet';
import { TaskIssueSummary } from './task-issue-summary';

const TERMINAL_STATUSES = new Set([
  'complete',
  'partial',
  'failed',
  'skipped',
  'cancelled',
]);

const STATUS_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部' },
  { value: 'queued', label: '排队中' },
  { value: 'running', label: '运行中' },
  { value: 'complete', label: '已完成' },
  { value: 'partial', label: '部分完成' },
  { value: 'failed', label: '失败' },
  { value: 'skipped', label: '已跳过' },
  { value: 'cancelled', label: '已取消' },
];

const STATUS_LABELS: Record<
  string,
  {
    label: string;
    variant: 'default' | 'destructive' | 'warning' | 'secondary';
  }
> = {
  complete: { label: '已完成', variant: 'default' },
  succeeded: { label: '已完成', variant: 'default' },
  partial: { label: '部分完成', variant: 'warning' },
  running: { label: '运行中', variant: 'warning' },
  queued: { label: '排队中', variant: 'secondary' },
  failed: { label: '失败', variant: 'destructive' },
  skipped: { label: '已跳过', variant: 'secondary' },
  cancelled: { label: '已取消', variant: 'secondary' },
};

const GATE_LABELS: Record<
  string,
  {
    label: string;
    variant: 'success' | 'destructive' | 'warning' | 'secondary';
  }
> = {
  pass: { label: '通过', variant: 'success' },
  overridden: { label: '已放行', variant: 'warning' },
  blocked_findings: { label: '阻断(发现)', variant: 'destructive' },
  blocked_partial: { label: '阻断(部分)', variant: 'destructive' },
  blocked_failed: { label: '阻断(失败)', variant: 'destructive' },
  block: { label: '阻断', variant: 'destructive' },
};

const DELIVERY_LABELS: Record<
  string,
  {
    label: string;
    variant: 'success' | 'destructive' | 'warning' | 'secondary';
  }
> = {
  sent: { label: '已发送', variant: 'success' },
  failed: { label: '发送失败', variant: 'destructive' },
  queued: { label: '排队中', variant: 'secondary' },
  pending: { label: '待发送', variant: 'secondary' },
  skipped: { label: '已跳过', variant: 'secondary' },
};

function formatDurationCompact(sec: unknown): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec)) return '未知';
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}m ${s}s`;
}

function jobRawStatus(item: LegacyJobItem): string {
  return (
    item.status ??
    item.effective_status ??
    item.list_status ??
    'unknown'
  ).toLowerCase();
}

function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function buildSearchParams(params: URLSearchParams): TaskSearchQueryParams {
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = Math.min(
    100,
    Math.max(10, Number(params.get('page_size')) || 25),
  );
  const repoId = params.get('repository_id');
  const status = params.get('status');
  const view = params.get('view');
  const feedbackState = params.get('feedback_state');
  const source = params.get('source');
  const commitAuthor = params.get('commit_author');
  const targetBranch = params.get('target_branch');
  const mrIid = params.get('mr_iid');
  const sha = params.get('sha');
  const since = params.get('since');
  const until = params.get('until');
  const includeSuperseded = params.get('include_superseded') === 'true';

  return {
    page,
    page_size: pageSize,
    ...(repoId && /^\d+$/.test(repoId)
      ? { repository_id: Number(repoId) }
      : {}),
    ...(status
      ? {
          status: status as TaskSearchQueryParams['status'],
        }
      : {}),
    ...(view ? { view: view as TaskSearchQueryParams['view'] } : {}),
    ...(feedbackState
      ? {
          feedback_state:
            feedbackState as TaskSearchQueryParams['feedback_state'],
        }
      : {}),
    ...(source ? { source: source as TaskSearchQueryParams['source'] } : {}),
    ...(commitAuthor ? { commit_author: commitAuthor } : {}),
    ...(targetBranch ? { target_branch: targetBranch } : {}),
    ...(mrIid && /^\d+$/.test(mrIid) ? { mr_iid: Number(mrIid) } : {}),
    ...(sha ? { sha } : {}),
    ...(since ? { since } : {}),
    ...(until ? { until } : {}),
    ...(includeSuperseded ? { include_superseded: true } : {}),
  };
}

/** 评审任务检索、快捷筛选与批量操作。 */
export function ReviewJobsTable() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [mrSheetOpen, setMrSheetOpen] = useState(false);
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);
  const [batchResult, setBatchResult] = useState<{
    accepted: number[];
    rejected: number[];
    summary: string;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LegacyJobItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [branchDraft, setBranchDraft] = useState(
    searchParams.get('target_branch') ?? '',
  );
  const [refDraft, setRefDraft] = useState(
    searchParams.get('mr_iid') ?? searchParams.get('sha') ?? '',
  );
  const [sinceDraft, setSinceDraft] = useState(searchParams.get('since') ?? '');
  const [untilDraft, setUntilDraft] = useState(searchParams.get('until') ?? '');

  const queryParams = useMemo(
    () => buildSearchParams(searchParams),
    [searchParams],
  );

  const jobsQuery = useQuery(reviewJobsSearchQuery(queryParams));
  const repositoriesQuery = useQuery(reviewJobsRepositoriesQuery());

  const retryMutation = useRetryReviewJob();
  const batchRetryMutation = useBatchRetryReviewJobs();
  const cancelMutation = useCancelReviewJob();
  const deleteMutation = useDeleteReviewJob();

  const data = jobsQuery.data;
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const page = data?.page ?? queryParams.page ?? 1;
  const pageSize = data?.page_size ?? queryParams.page_size ?? 25;
  const statusCounts = data?.status_counts ?? data?.counts ?? {};
  const feedbackCounts = data?.feedback_counts ?? {};
  const gateBlockedCount = data?.gate_blocked_count ?? 0;
  const repositories = repositoriesQuery.data ?? [];

  const selectableIds = useMemo(
    () =>
      items
        .filter(
          (item) =>
            TERMINAL_STATUSES.has(jobRawStatus(item)) &&
            !item.active_recovery_id,
        )
        .map((item) => item.id),
    [items],
  );
  const activeSelected = useMemo(
    () => selectedIds.filter((id) => selectableIds.includes(id)),
    [selectedIds, selectableIds],
  );

  function updateUrl(mutator: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(searchParams.toString());
    mutator(next);
    setSelectedIds([]);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function applyStatus(statusValue: string) {
    updateUrl((next) => {
      next.delete('page');
      next.delete('status');
      next.delete('view');
      if (statusValue) next.set('status', statusValue);
    });
  }

  function toggleGateBlocked() {
    updateUrl((next) => {
      next.delete('page');
      next.delete('status');
      if (searchParams.get('view') === 'gate_blocked') {
        next.delete('view');
      } else {
        next.set('view', 'gate_blocked');
      }
    });
  }

  function toggleFeedbackState(value: 'pending' | 'handled') {
    updateUrl((next) => {
      next.delete('page');
      if (searchParams.get('feedback_state') === value) {
        next.delete('feedback_state');
      } else {
        next.set('feedback_state', value);
      }
    });
  }

  function applyTextFilters(event: React.FormEvent) {
    event.preventDefault();
    updateUrl((next) => {
      next.delete('page');
      const b = branchDraft.trim();
      const refVal = refDraft.trim().replace(/^!/, '');
      if (b) next.set('target_branch', b);
      else next.delete('target_branch');
      next.delete('mr_iid');
      next.delete('sha');
      if (refVal) {
        if (/^\d+$/.test(refVal)) next.set('mr_iid', refVal);
        else next.set('sha', refVal);
      }
      if (sinceDraft) next.set('since', sinceDraft);
      else next.delete('since');
      if (untilDraft) next.set('until', untilDraft);
      else next.delete('until');
    });
  }

  function resetAllFilters() {
    setBranchDraft('');
    setRefDraft('');
    setSinceDraft('');
    setUntilDraft('');
    setSelectedIds([]);
    router.replace(pathname, { scroll: false });
  }

  function toggleSelectAll() {
    if (
      selectableIds.length > 0 &&
      activeSelected.length === selectableIds.length
    ) {
      setSelectedIds([]);
    } else {
      setSelectedIds(selectableIds);
    }
  }

  function toggleRow(id: number) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function handleBatchRetryConfirm() {
    const frozen = [...activeSelected];
    if (frozen.length === 0) return;
    setActionError(null);
    setBatchResult(null);
    try {
      const results = await batchRetryMutation.mutateAsync(frozen);
      const accepted: number[] = [];
      const rejected: number[] = [];
      for (const row of results) {
        const id = Number(row.job_id ?? row.id);
        const ok = Boolean(row.accepted ?? row.ok ?? row.status === 'queued');
        if (!Number.isNaN(id)) {
          if (ok) accepted.push(id);
          else rejected.push(id);
        }
      }
      if (accepted.length === 0 && rejected.length === 0) {
        setSelectedIds([]);
        setBatchResult({
          accepted: frozen,
          rejected: [],
          summary: `已提交 ${frozen.length} 条任务的批量重审`,
        });
      } else {
        setSelectedIds(rejected);
        setBatchResult({
          accepted,
          rejected,
          summary: `批量重审完成：成功入队 ${accepted.length} 条${rejected.length > 0 ? `，拒绝 ${rejected.length} 条（已保留勾选）` : ''}`,
        });
      }
      setBatchConfirmOpen(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '批量重审失败');
    }
  }

  async function handleDeleteConfirm() {
    if (!deleteTarget) return;
    setActionError(null);
    const raw = jobRawStatus(deleteTarget);
    const expectedStatus = (TERMINAL_STATUSES.has(raw) ? raw : 'complete') as
      | 'complete'
      | 'partial'
      | 'failed'
      | 'skipped'
      | 'cancelled';
    try {
      await deleteMutation.mutateAsync({
        jobId: deleteTarget.id,
        body: {
          expected_status: expectedStatus,
          expected_attempts: deleteTarget.attempts ?? 1,
          expected_finished_at: deleteTarget.finished_at ?? null,
        },
      });
      setDeleteTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '删除任务失败');
    }
  }

  const currentSearch = searchParams.toString();
  const detailHref = (id: number) =>
    currentSearch ? `/jobs/${id}?${currentSearch}` : `/jobs/${id}`;

  const activeStatus =
    searchParams.get('view') ?? searchParams.get('status') ?? '';
  const activeFeedback = searchParams.get('feedback_state') ?? '';

  const primaryFilters = (
    <>
      <select
        aria-label="来源筛选"
        className="h-10 min-w-0 rounded-md border border-input bg-surface px-2.5 text-sm text-foreground outline-none focus:border-accent"
        onChange={(e) =>
          updateUrl((next) => {
            next.delete('page');
            if (e.target.value) next.set('source', e.target.value);
            else next.delete('source');
          })
        }
        value={searchParams.get('source') ?? ''}
      >
        <option value="">全部来源</option>
        <option value="premerge">合并前 MR</option>
        <option value="mr">合并后 MR</option>
        <option value="push">目标分支 Push</option>
      </select>

      <select
        aria-label="项目筛选"
        className="h-10 min-w-0 rounded-md border border-input bg-surface px-2.5 text-sm text-foreground outline-none focus:border-accent"
        onChange={(e) =>
          updateUrl((next) => {
            next.delete('page');
            if (e.target.value) next.set('repository_id', e.target.value);
            else next.delete('repository_id');
          })
        }
        value={searchParams.get('repository_id') ?? ''}
      >
        <option value="">全部项目</option>
        {repositories.map((repo) => (
          <option key={repo.id} value={String(repo.id)}>
            {repo.name}
          </option>
        ))}
      </select>

      <CommitAuthorSelect
        className="h-10 min-w-0 rounded-md text-sm"
        onChange={(val) =>
          updateUrl((next) => {
            next.delete('page');
            if (val) next.set('commit_author', val);
            else next.delete('commit_author');
          })
        }
        repositoryId={searchParams.get('repository_id') ?? ''}
        scope="tasks"
        value={searchParams.get('commit_author') ?? ''}
      />
    </>
  );

  return (
    <div className="space-y-2.5 md:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border md:min-h-[70px] md:items-start md:pb-5">
        <h1 className="text-xl font-bold tracking-tight md:text-2xl">
          评审任务
        </h1>
        <div className="flex flex-wrap items-center gap-1.5">
          {session.canOperate ? (
            <Button
              disabled={batchRetryMutation.isPending}
              onClick={() => setMrSheetOpen(true)}
              size="sm"
              className="h-10 rounded-md px-4 text-sm"
            >
              <Plus className="size-4" />
              补触发 MR
            </Button>
          ) : null}

          <Button
            aria-label="刷新任务"
            className="h-11 w-11 rounded-md bg-surface md:size-10"
            disabled={jobsQuery.isFetching || batchRetryMutation.isPending}
            onClick={() => void jobsQuery.refetch()}
            size="icon"
            variant="outline"
          >
            <RefreshCw
              className={`size-4 ${jobsQuery.isFetching ? 'animate-spin' : ''}`}
            />
          </Button>
        </div>
      </div>

      <ReviewWorkbenchNav current="/jobs" />

      <Card className="rounded-lg p-2.5 md:p-4">
        <CardContent className="space-y-4">
          {/* 状态与反馈快捷条 */}
          <div className="relative flex items-center justify-between gap-2 overflow-x-auto rounded-lg bg-secondary px-1 py-1 md:flex-wrap md:overflow-visible md:px-2">
            <div className="flex shrink-0 items-center gap-0.5 md:gap-1">
              {STATUS_FILTERS.slice(0, 6).map((item) => {
                const isActive = activeStatus === item.value;
                const count = item.value
                  ? statusCounts[item.value]
                  : (statusCounts.total ?? total);
                return (
                  <Button
                    aria-pressed={isActive}
                    className="h-[30px] gap-1.5 rounded-sm px-2 text-sm font-medium"
                    disabled={batchRetryMutation.isPending}
                    key={item.value || 'all'}
                    onClick={() => applyStatus(item.value)}
                    size="sm"
                    variant={isActive ? 'default' : 'ghost'}
                  >
                    {item.label}
                    <span className="text-xs tabular-nums opacity-85">
                      {count ?? '—'}
                    </span>
                  </Button>
                );
              })}

              <RowActionsMenu label="更多状态" visibleLabel="更多状态">
                {(close) =>
                  STATUS_FILTERS.slice(6).map(({ value, label }) => (
                    <Button
                      aria-pressed={activeStatus === value}
                      disabled={batchRetryMutation.isPending}
                      key={value}
                      onClick={() => {
                        close();
                        applyStatus(value);
                      }}
                      size="sm"
                      variant={activeStatus === value ? 'default' : 'ghost'}
                    >
                      {label} {statusCounts[value] ?? '—'}
                    </Button>
                  ))
                }
              </RowActionsMenu>
              <Button
                aria-pressed={activeStatus === 'gate_blocked'}
                disabled={batchRetryMutation.isPending}
                onClick={toggleGateBlocked}
                size="sm"
                variant={
                  activeStatus === 'gate_blocked' ? 'destructive' : 'ghost'
                }
              >
                门禁阻断
                <span className="ml-1.5 rounded bg-black/10 px-1 text-[11px]">
                  {gateBlockedCount}
                </span>
              </Button>
            </div>

            <fieldset className="flex shrink-0 items-center gap-1.5 border-border border-l pl-1">
              <legend className="sr-only">反馈状态快捷筛选</legend>
              {(
                [
                  ['pending', '待反馈'],
                  ['handled', '已反馈'],
                ] as const
              ).map(([value, label]) => {
                const isActive = activeFeedback === value;
                return (
                  <Button
                    aria-pressed={isActive}
                    disabled={batchRetryMutation.isPending}
                    key={value}
                    onClick={() => toggleFeedbackState(value)}
                    size="sm"
                    variant={isActive ? 'default' : 'ghost'}
                  >
                    {label}
                    <span className="ml-1.5 rounded bg-black/10 px-1 text-[11px]">
                      {feedbackCounts[value] ?? '—'}
                    </span>
                  </Button>
                );
              })}
            </fieldset>
          </div>

          {/* 组合筛选表单 */}
          <form
            className="flex items-center gap-1.5 lg:gap-2"
            onSubmit={applyTextFilters}
          >
            <Input
              aria-label="MR 编号或提交 SHA"
              className="h-10 min-w-0 flex-1 rounded-md bg-surface text-xs md:text-sm lg:flex-[1.25]"
              onChange={(e) => setRefDraft(e.target.value)}
              placeholder="MR 编号或 SHA"
              value={refDraft}
            />

            <div className="hidden min-w-0 flex-[3] grid-cols-3 items-center gap-2 md:grid">
              {primaryFilters}
            </div>

            <details className="relative">
              <summary className="flex h-10 cursor-pointer list-none items-center whitespace-nowrap rounded-md border border-input bg-surface px-2 text-xs md:px-3 md:text-sm">
                更多筛选
              </summary>
              <fieldset className="absolute top-full -right-14 z-20 mt-1 flex w-[min(440px,80vw)] md:right-0 flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-3 shadow">
                <legend className="sr-only">其他任务条件</legend>
                <div className="flex w-full flex-wrap gap-2 md:hidden">
                  {primaryFilters}
                </div>
                <Input
                  aria-label="目标分支"
                  className="h-9 w-28 text-xs"
                  onChange={(e) => setBranchDraft(e.target.value)}
                  placeholder="目标分支"
                  value={branchDraft}
                />
                <Input
                  aria-label="创建起始日期"
                  className="h-9 w-34 text-xs"
                  onChange={(e) => setSinceDraft(e.target.value)}
                  type="date"
                  value={sinceDraft}
                />
                <Input
                  aria-label="创建结束日期"
                  className="h-9 w-34 text-xs"
                  onChange={(e) => setUntilDraft(e.target.value)}
                  type="date"
                  value={untilDraft}
                />

                <label className="flex items-center gap-1.5 text-xs text-muted">
                  <input
                    checked={searchParams.get('include_superseded') === 'true'}
                    onChange={(e) =>
                      updateUrl((next) => {
                        next.delete('page');
                        if (e.target.checked)
                          next.set('include_superseded', 'true');
                        else next.delete('include_superseded');
                      })
                    }
                    type="checkbox"
                  />
                  含失效版本
                </label>
              </fieldset>
            </details>

            <Button
              className="h-10 shrink-0 rounded-md px-2 md:px-4 md:text-sm"
              size="sm"
              type="submit"
            >
              <Search className="hidden size-4 md:block" /> 查询
            </Button>
            <Button
              aria-label="清空筛选"
              className="size-10 shrink-0 rounded-md"
              onClick={resetAllFilters}
              size="icon"
              type="button"
              variant="outline"
            >
              <X className="size-4" />
            </Button>
          </form>

          {/* 已启用筛选条件标签条 */}
          {(() => {
            const chips: Array<{ key: string; label: string; value: string }> =
              [];
            const repoVal = searchParams.get('repository_id');
            if (repoVal) {
              const repoName =
                repositories.find((r) => String(r.id) === repoVal)?.name ??
                `#${repoVal}`;
              chips.push({
                key: 'repository_id',
                label: '项目',
                value: repoName,
              });
            }
            const srcVal = searchParams.get('source');
            if (srcVal) {
              chips.push({
                key: 'source',
                label: '来源',
                value:
                  srcVal === 'premerge'
                    ? '合并前 MR'
                    : srcVal === 'mr'
                      ? '合并后 MR'
                      : '目标分支 Push',
              });
            }
            const authorVal = searchParams.get('commit_author');
            if (authorVal) {
              chips.push({
                key: 'commit_author',
                label: '提交人',
                value: authorVal,
              });
            }
            const tbVal = searchParams.get('target_branch');
            if (tbVal) {
              chips.push({ key: 'target_branch', label: '分支', value: tbVal });
            }
            const mrVal = searchParams.get('mr_iid');
            if (mrVal) {
              chips.push({ key: 'mr_iid', label: 'MR', value: `!${mrVal}` });
            }
            const shaVal = searchParams.get('sha');
            if (shaVal) {
              chips.push({ key: 'sha', label: 'SHA', value: shaVal });
            }
            const sinceVal = searchParams.get('since');
            if (sinceVal) {
              chips.push({ key: 'since', label: '起始', value: sinceVal });
            }
            const untilVal = searchParams.get('until');
            if (untilVal) {
              chips.push({ key: 'until', label: '结束', value: untilVal });
            }
            if (chips.length === 0) return null;
            return (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {chips.map((chip) => (
                  <span
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary/40 px-2 py-0.5 text-foreground"
                    key={chip.key}
                  >
                    {chip.label}：{chip.value}
                    <button
                      aria-label={`移除${chip.label}筛选`}
                      className="text-muted hover:text-foreground"
                      onClick={() =>
                        updateUrl((next) => {
                          next.delete(chip.key);
                          next.delete('page');
                        })
                      }
                      type="button"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
            );
          })()}

          {actionError ? (
            <div
              className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
              role="alert"
            >
              {actionError}
            </div>
          ) : null}

          {batchResult ? (
            <div className="space-y-1 rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
              <div>{batchResult.summary}</div>
              {batchResult.accepted.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  <span>已入队：</span>
                  {batchResult.accepted.map((id) => (
                    <Link
                      className="font-mono underline"
                      href={detailHref(id)}
                      key={`acc-${id}`}
                    >
                      #{id}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 批量重审栏 */}
          {session.canOperate && activeSelected.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/30 bg-accent/5 px-3 py-2 text-xs">
              <span>
                已选择 <strong>{activeSelected.length}</strong> 条终态任务
              </span>
              <div className="flex items-center gap-2">
                <Button onClick={() => setBatchConfirmOpen(true)} size="sm">
                  <RotateCcw className="mr-1.5 size-3.5" />
                  批量重新评审
                </Button>
                <Button
                  onClick={() => setSelectedIds([])}
                  size="sm"
                  variant="ghost"
                >
                  清空勾选
                </Button>
              </div>
            </div>
          ) : null}

          {jobsQuery.isError ? (
            <div
              className="rounded-lg border border-danger/30 bg-danger/10 p-4 text-sm text-danger"
              role="alert"
            >
              无法读取评审任务列表，请确认存量服务在线或会话有效。
              {jobsQuery.error instanceof Error && jobsQuery.error.message ? (
                <div className="mt-1 font-mono text-xs opacity-80">
                  {jobsQuery.error.message}
                </div>
              ) : null}
            </div>
          ) : jobsQuery.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted">
              当前筛选条件下暂无评审任务。
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-secondary/60">
                    {session.canOperate ? (
                      <TableHead className="w-10">
                        <input
                          aria-label="全选当前页可重审任务"
                          checked={
                            selectableIds.length > 0 &&
                            activeSelected.length === selectableIds.length
                          }
                          disabled={selectableIds.length === 0}
                          onChange={toggleSelectAll}
                          type="checkbox"
                        />
                      </TableHead>
                    ) : null}
                    <TableHead className="md:hidden">任务与评审摘要</TableHead>
                    <TableHead className="hidden md:table-cell">
                      任务 / 分支
                    </TableHead>
                    <TableHead className="hidden md:table-cell">
                      提交人
                    </TableHead>
                    <TableHead className="hidden md:table-cell">
                      评审状态
                    </TableHead>
                    <TableHead className="hidden md:table-cell">
                      发现 / 价值反馈
                    </TableHead>
                    <TableHead className="hidden md:table-cell">飞书</TableHead>
                    <TableHead className="hidden md:table-cell">
                      耗时 / 尝试
                    </TableHead>
                    <TableHead className="hidden md:table-cell">
                      创建时间
                    </TableHead>
                    <TableHead className="hidden text-right md:table-cell">
                      操作
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((job) => {
                    const status = jobRawStatus(job);
                    const statusMeta = STATUS_LABELS[status] ?? {
                      label: status,
                      variant: 'secondary' as const,
                    };
                    const gateDecision = job.gate_decision ?? '';
                    const gateMeta = GATE_LABELS[gateDecision];
                    const isTerminal =
                      TERMINAL_STATUSES.has(status) && !job.active_recovery_id;
                    const isActive =
                      status === 'queued' || status === 'running';
                    const repoLabel =
                      job.repository_name ??
                      job.repo_name ??
                      job.project_path ??
                      `项目 #${job.repository_id ?? '-'}`;
                    const notifyStatus =
                      job.delivery_status ?? job.notification_status ?? null;
                    const deliveryMeta = notifyStatus
                      ? (DELIVERY_LABELS[notifyStatus] ?? {
                          label: notifyStatus,
                          variant: 'secondary' as const,
                        })
                      : null;
                    const rec = job as Record<string, unknown>;
                    const timingObj = (rec.timing ?? null) as Record<
                      string,
                      unknown
                    > | null;
                    const durationSec =
                      timingObj?.cumulative_execution_seconds ??
                      timingObj?.execution_seconds ??
                      rec.execution_seconds ??
                      rec.duration_seconds;
                    const taskSource =
                      job.source === 'push'
                        ? 'Push'
                        : job.mr_iid
                          ? `MR !${job.mr_iid}`
                          : job.target_branch;
                    const recoveryFailed = Number(
                      rec.recovery_delivery_failed_count ?? 0,
                    );

                    return (
                      <TableRow
                        className="cursor-pointer hover:bg-secondary/25"
                        key={job.id}
                        onClick={() => router.push(detailHref(job.id))}
                      >
                        {session.canOperate ? (
                          <TableCell onClick={(e) => e.stopPropagation()}>
                            <input
                              aria-label={`选择任务 #${job.id}`}
                              checked={activeSelected.includes(job.id)}
                              disabled={!isTerminal}
                              onChange={() => toggleRow(job.id)}
                              type="checkbox"
                            />
                          </TableCell>
                        ) : null}
                        <TableCell
                          className="min-w-0 space-y-2.5 py-4 md:hidden"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Link
                              className="min-w-0 break-words text-sm font-medium text-accent"
                              href={detailHref(job.id)}
                            >
                              任务 #{job.id} · {repoLabel}
                            </Link>
                            <Badge variant={statusMeta.variant}>
                              {statusMeta.label}
                            </Badge>
                            {job.superseded ? (
                              <Badge variant="outline">已失效</Badge>
                            ) : null}
                            {gateMeta ? (
                              <Badge variant={gateMeta.variant}>
                                {gateMeta.label}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="text-xs text-muted">
                            {taskSource ?? '—'}
                            {job.commit_sha
                              ? ` · ${job.commit_sha.slice(0, 8)}`
                              : ''}
                          </p>
                          <div className="text-xs">
                            <TaskIssueSummary job={job} />
                          </div>
                          <details className="border-t border-border pt-2 text-xs text-muted">
                            <summary className="cursor-pointer font-medium">
                              提交、耗时与通知
                            </summary>
                            <dl className="mt-2 grid grid-cols-2 gap-2">
                              <dt>提交人</dt>
                              <dd>{job.commit_author || '未记录'}</dd>
                              <dt>耗时 / 尝试</dt>
                              <dd>
                                {formatDurationCompact(durationSec)} /{' '}
                                {job.attempts ?? 1} 次
                              </dd>
                              <dt>飞书</dt>
                              <dd>{deliveryMeta?.label ?? '未创建'}</dd>
                              <dt>创建时间</dt>
                              <dd>
                                {formatDateTime(
                                  job.created_at ?? job.finished_at,
                                )}
                              </dd>
                            </dl>
                          </details>
                          <div className="flex flex-wrap items-center gap-3 text-sm">
                            <Link
                              className="text-accent hover:underline"
                              href={detailHref(job.id)}
                            >
                              查看详情
                            </Link>
                            {session.canDelete && isTerminal ? (
                              <button
                                className="text-danger hover:underline"
                                onClick={() => setDeleteTarget(job)}
                                type="button"
                              >
                                删除
                              </button>
                            ) : null}
                            {session.canOperate && isActive ? (
                              <button
                                className="text-muted hover:underline"
                                disabled={
                                  cancelMutation.isPending ||
                                  Boolean(job.cancel_requested)
                                }
                                onClick={() => cancelMutation.mutate(job.id)}
                                type="button"
                              >
                                {job.cancel_requested ? '停止中' : '停止'}
                              </button>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link
                              className="font-semibold text-accent hover:underline"
                              href={detailHref(job.id)}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {repoLabel}
                            </Link>
                            <span className="rounded bg-secondary px-1.5 font-mono text-xs text-muted">
                              #{job.id}
                            </span>
                            {job.superseded ? (
                              <Badge variant="outline">已失效</Badge>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                            {taskSource}
                            {job.commit_sha ? (
                              <span>· {job.commit_sha.slice(0, 8)}</span>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="hidden text-xs text-muted md:table-cell">
                          {job.commit_author || '未记录'}
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <div className="flex flex-col items-start gap-1">
                            <div className="flex flex-wrap items-center gap-1">
                              <Badge variant={statusMeta.variant}>
                                {statusMeta.label}
                              </Badge>
                              {gateMeta ? (
                                <Badge variant={gateMeta.variant}>
                                  {gateMeta.label}
                                </Badge>
                              ) : null}
                            </div>
                            {job.active_recovery_id ? (
                              <span className="text-[11px] text-accent">
                                补审中
                              </span>
                            ) : status === 'partial' ? (
                              <span className="text-[11px] text-warning">
                                覆盖不完整
                              </span>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="hidden text-xs md:table-cell">
                          <TaskIssueSummary job={job} />
                        </TableCell>
                        <TableCell className="hidden text-xs md:table-cell">
                          {deliveryMeta ? (
                            <Badge variant={deliveryMeta.variant}>
                              {deliveryMeta.label}
                            </Badge>
                          ) : (
                            <span className="text-muted">未创建</span>
                          )}
                          {recoveryFailed > 0 ? (
                            <div className="mt-0.5 text-[11px] text-danger">
                              补充失败 {recoveryFailed}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell className="hidden whitespace-nowrap text-xs text-muted md:table-cell">
                          <div className="font-medium text-foreground">
                            {formatDurationCompact(durationSec)}
                          </div>
                          <div className="text-[11px]">
                            {job.attempts ?? 1} 次
                          </div>
                        </TableCell>
                        <TableCell className="hidden whitespace-nowrap text-xs text-muted md:table-cell">
                          {formatDateTime(job.created_at ?? job.finished_at)}
                        </TableCell>
                        <TableCell
                          className="hidden text-right md:table-cell"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex justify-end gap-1.5">
                            <Button asChild size="sm" variant="link">
                              <Link href={detailHref(job.id)}>详情</Link>
                            </Button>
                            {(session.canOperate && (isTerminal || isActive)) ||
                            (session.canDelete && isTerminal) ? (
                              <RowActionsMenu label={`任务 ${job.id} 更多操作`}>
                                {(close) => (
                                  <>
                                    {session.canOperate && isTerminal ? (
                                      <Button
                                        disabled={retryMutation.isPending}
                                        onClick={() => {
                                          close();
                                          if (
                                            window.confirm(
                                              `重新评审任务 #${job.id}？将再次调用模型并可能产生费用。`,
                                            )
                                          ) {
                                            retryMutation.mutate(job.id);
                                          }
                                        }}
                                        size="sm"
                                        variant="outline"
                                      >
                                        重新评审
                                      </Button>
                                    ) : null}
                                    {session.canOperate && isActive ? (
                                      <Button
                                        disabled={
                                          cancelMutation.isPending ||
                                          Boolean(job.cancel_requested)
                                        }
                                        onClick={() => {
                                          close();
                                          cancelMutation.mutate(job.id);
                                        }}
                                        size="sm"
                                        variant="outline"
                                      >
                                        <StopCircle className="mr-1 size-3.5" />
                                        {job.cancel_requested
                                          ? '停止中'
                                          : '停止'}
                                      </Button>
                                    ) : null}
                                    {session.canDelete && isTerminal ? (
                                      <Button
                                        aria-label={`删除任务 #${job.id}`}
                                        onClick={() => {
                                          close();
                                          setDeleteTarget(job);
                                        }}
                                        size="sm"
                                        variant="ghost"
                                      >
                                        <Trash2 className="size-3.5 text-danger" />{' '}
                                        删除
                                      </Button>
                                    ) : null}
                                  </>
                                )}
                              </RowActionsMenu>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          <ListPagination
            disabled={jobsQuery.isPending || jobsQuery.isError}
            label="任务分页"
            onPage={(nextPage) =>
              updateUrl((next) => next.set('page', String(nextPage)))
            }
            onPageSize={(size) =>
              updateUrl((next) => {
                next.set('page_size', String(size));
                next.delete('page');
              })
            }
            page={page}
            pageSize={pageSize}
            pageSizeOptions={[10, 20, 25, 50, 100]}
            total={jobsQuery.data ? total : undefined}
          />
        </CardContent>
      </Card>

      <MrTriggerSheet
        disabled={batchRetryMutation.isPending}
        onOpenChange={setMrSheetOpen}
        open={mrSheetOpen}
        repositories={repositories}
      />

      {/* 批量重审费用确认弹窗 */}
      <Dialog onOpenChange={setBatchConfirmOpen} open={batchConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认批量重新评审</DialogTitle>
            <DialogDescription>
              即将对选中的 {activeSelected.length}{' '}
              条任务重新触发模型评审，将再次消耗模型 Token 并可能产生费用。
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2 font-mono text-xs text-foreground">
            任务 ID：{activeSelected.map((id) => `#${id}`).join(', ')}
          </div>
          <DialogFooter>
            <Button
              onClick={() => setBatchConfirmOpen(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={batchRetryMutation.isPending}
              onClick={() => void handleBatchRetryConfirm()}
              type="button"
            >
              {batchRetryMutation.isPending ? '提交中…' : '确认批量重审'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除任务确认弹窗 */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        open={Boolean(deleteTarget)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除评审任务 #{deleteTarget?.id}</DialogTitle>
            <DialogDescription>
              删除后该任务的评审结论、发现、价值反馈、补审记录及报告工件将被永久移除且不可恢复；不会撤回已发送的飞书消息或
              GitLab 评论。
            </DialogDescription>
          </DialogHeader>
          {deleteTarget ? (
            <div className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-foreground">
              项目：
              {deleteTarget.repository_name ??
                `#${deleteTarget.repository_id ?? '-'}`}{' '}
              · 状态：
              {STATUS_LABELS[jobRawStatus(deleteTarget)]?.label ??
                jobRawStatus(deleteTarget)}{' '}
              · 尝试 {deleteTarget.attempts ?? 1} 次
            </div>
          ) : null}
          <DialogFooter>
            <Button
              onClick={() => setDeleteTarget(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={deleteMutation.isPending}
              onClick={() => void handleDeleteConfirm()}
              type="button"
              variant="destructive"
            >
              {deleteMutation.isPending ? '删除中…' : '确认删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
