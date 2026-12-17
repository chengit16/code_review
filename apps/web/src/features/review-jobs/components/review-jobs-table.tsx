'use client';

import { useQuery } from '@tanstack/react-query';
import {
  GitPullRequest,
  RefreshCw,
  RotateCcw,
  StopCircle,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { CommitAuthorSelect } from '@/components/shared/commit-author-select';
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
    variant: 'success' | 'destructive' | 'warning' | 'secondary';
  }
> = {
  complete: { label: '已完成', variant: 'success' },
  succeeded: { label: '已完成', variant: 'success' },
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
  if (typeof sec !== 'number' || !Number.isFinite(sec)) return '—';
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

/** 评审任务检索与批量操作表：1:1 对齐 8781 筛选、计数、补触发、批量重审与分页。 */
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
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {session.canOperate ? (
            <Button
              disabled={batchRetryMutation.isPending}
              onClick={() => setMrSheetOpen(true)}
              size="sm"
            >
              <GitPullRequest className="mr-1.5 size-4" />
              补触发 MR
            </Button>
          ) : null}
          <Button asChild size="sm" variant="outline">
            <Link href="/findings">按发现查看</Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href="/events">合并事件记录</Link>
          </Button>
        </div>

        <Button
          disabled={jobsQuery.isFetching || batchRetryMutation.isPending}
          onClick={() => void jobsQuery.refetch()}
          size="sm"
          variant="outline"
        >
          <RefreshCw
            className={`mr-1.5 size-3.5 ${jobsQuery.isFetching ? 'animate-spin' : ''}`}
          />
          刷新
        </Button>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-5">
          {/* 状态与反馈快捷条 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {STATUS_FILTERS.map((item) => {
                const isActive = activeStatus === item.value;
                const count = item.value
                  ? statusCounts[item.value]
                  : (statusCounts.total ?? total);
                return (
                  <Button
                    aria-pressed={isActive}
                    disabled={batchRetryMutation.isPending}
                    key={item.value || 'all'}
                    onClick={() => applyStatus(item.value)}
                    size="sm"
                    variant={isActive ? 'default' : 'outline'}
                  >
                    {item.label}
                    <span className="ml-1.5 rounded bg-black/10 px-1 text-[11px]">
                      {count ?? '—'}
                    </span>
                  </Button>
                );
              })}

              <Button
                aria-pressed={activeStatus === 'gate_blocked'}
                disabled={batchRetryMutation.isPending}
                onClick={toggleGateBlocked}
                size="sm"
                variant={
                  activeStatus === 'gate_blocked' ? 'destructive' : 'outline'
                }
              >
                门禁阻断
                <span className="ml-1.5 rounded bg-black/10 px-1 text-[11px]">
                  {gateBlockedCount}
                </span>
              </Button>
            </div>

            <fieldset className="flex items-center gap-1.5 border-0 p-0">
              <legend className="sr-only">反馈状态快捷筛选</legend>
              <span className="text-xs text-muted">反馈状态</span>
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
                    variant={isActive ? 'default' : 'outline'}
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
            className="flex flex-wrap items-center gap-2"
            onSubmit={applyTextFilters}
          >
            <select
              aria-label="来源筛选"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs text-foreground outline-none focus:border-accent"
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
              className="h-9 max-w-48 rounded-lg border border-input bg-surface px-2.5 text-xs text-foreground outline-none focus:border-accent"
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

            <Input
              aria-label="目标分支"
              className="h-9 w-28 text-xs"
              onChange={(e) => setBranchDraft(e.target.value)}
              placeholder="目标分支"
              value={branchDraft}
            />
            <Input
              aria-label="MR 编号或提交 SHA"
              className="h-9 w-36 text-xs"
              onChange={(e) => setRefDraft(e.target.value)}
              placeholder="MR 编号或 SHA"
              value={refDraft}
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

            <Button size="sm" type="submit" variant="secondary">
              查询
            </Button>
            {currentSearch ? (
              <Button
                onClick={resetAllFilters}
                size="sm"
                type="button"
                variant="ghost"
              >
                重置
              </Button>
            ) : null}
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
                  <TableRow>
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
                    <TableHead>任务 / 项目</TableHead>
                    <TableHead>提交人</TableHead>
                    <TableHead>评审状态</TableHead>
                    <TableHead>发现 / 价值反馈</TableHead>
                    <TableHead>飞书</TableHead>
                    <TableHead>耗时 / 尝试</TableHead>
                    <TableHead>创建时间</TableHead>
                    <TableHead className="text-right">操作</TableHead>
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
                    const findingCount =
                      job.finding_count ??
                      job.issue_summary?.finding_count ??
                      0;
                    const fbSummary = job.feedback_summary as
                      | Record<string, number>
                      | undefined;
                    const pendingFb =
                      job.pending_feedback_count ?? fbSummary?.unmarked ?? 0;
                    const helpfulFb = fbSummary?.helpful ?? 0;
                    const fpFb = fbSummary?.false_positive ?? 0;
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
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link
                              className="font-medium text-foreground hover:text-accent hover:underline"
                              href={detailHref(job.id)}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {repoLabel}
                            </Link>
                            <span className="font-mono text-xs text-accent">
                              #{job.id}
                            </span>
                            {job.superseded ? (
                              <Badge variant="outline">已失效</Badge>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                            {job.mr_iid ? <span>!{job.mr_iid}</span> : null}
                            {job.target_branch ? (
                              <span className="font-mono">
                                {job.target_branch}
                              </span>
                            ) : null}
                            {job.commit_sha ? (
                              <code className="rounded bg-secondary px-1 font-mono text-[10px]">
                                {job.commit_sha.slice(0, 8)}
                              </code>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-muted">
                          {job.commit_author || '未记录'}
                        </TableCell>
                        <TableCell>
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
                        <TableCell>
                          <div className="space-y-0.5 text-xs">
                            <div className="font-medium text-foreground">
                              {findingCount} 条发现
                            </div>
                            {findingCount > 0 ? (
                              <div className="flex flex-wrap gap-1.5 text-[11px] text-muted">
                                {helpfulFb > 0 ? (
                                  <span className="text-success">
                                    已采纳 {helpfulFb}
                                  </span>
                                ) : null}
                                {fpFb > 0 ? (
                                  <span className="text-danger">
                                    误报 {fpFb}
                                  </span>
                                ) : null}
                                {pendingFb > 0 ? (
                                  <span className="text-warning">
                                    待反馈 {pendingFb}
                                  </span>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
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
                        <TableCell className="whitespace-nowrap text-xs text-muted">
                          <div className="font-medium text-foreground">
                            {formatDurationCompact(durationSec)}
                          </div>
                          <div className="text-[11px]">
                            {job.attempts ?? 1} 次尝试
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted">
                          {formatDateTime(job.created_at ?? job.finished_at)}
                        </TableCell>
                        <TableCell
                          className="text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex justify-end gap-1.5">
                            <Button asChild size="sm" variant="ghost">
                              <Link href={detailHref(job.id)}>详情</Link>
                            </Button>
                            {session.canOperate && isTerminal ? (
                              <Button
                                disabled={retryMutation.isPending}
                                onClick={() => {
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
                                重审
                              </Button>
                            ) : null}
                            {session.canOperate && isActive ? (
                              <Button
                                disabled={
                                  cancelMutation.isPending ||
                                  Boolean(job.cancel_requested)
                                }
                                onClick={() => cancelMutation.mutate(job.id)}
                                size="sm"
                                variant="outline"
                              >
                                <StopCircle className="mr-1 size-3.5" />
                                {job.cancel_requested ? '停止中' : '停止'}
                              </Button>
                            ) : null}
                            {session.canDelete && isTerminal ? (
                              <Button
                                aria-label={`删除任务 #${job.id}`}
                                onClick={() => setDeleteTarget(job)}
                                size="sm"
                                variant="ghost"
                              >
                                <Trash2 className="size-3.5 text-danger" />
                              </Button>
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

          {/* 服务端分页 */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted">
            <div>
              共 <strong className="text-foreground">{total}</strong> 条任务 ·
              第 {page} / {totalPages} 页
            </div>
            <div className="flex items-center gap-2">
              <select
                aria-label="每页条数"
                className="h-8 rounded-md border border-input bg-surface px-2 text-xs text-foreground"
                onChange={(e) =>
                  updateUrl((next) => {
                    next.set('page_size', e.target.value);
                    next.delete('page');
                  })
                }
                value={String(pageSize)}
              >
                {[10, 20, 25, 50, 100].map((size) => (
                  <option key={size} value={String(size)}>
                    {size} 条/页
                  </option>
                ))}
              </select>
              <Button
                disabled={page <= 1}
                onClick={() =>
                  updateUrl((next) => next.set('page', String(page - 1)))
                }
                size="sm"
                variant="outline"
              >
                上一页
              </Button>
              <Button
                disabled={page >= totalPages}
                onClick={() =>
                  updateUrl((next) => next.set('page', String(page + 1)))
                }
                size="sm"
                variant="outline"
              >
                下一页
              </Button>
            </div>
          </div>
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
