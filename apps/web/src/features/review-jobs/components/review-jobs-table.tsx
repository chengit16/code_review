'use client';

import { useQuery } from '@tanstack/react-query';
import {
  Eye,
  GitBranch,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { CommitAuthorSelect } from '@/components/shared/commit-author-select';
import { ListPagination } from '@/components/shared/list-pagination';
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
import {
  IconAction,
  TableIconActions,
  TableIconButton,
  TableIconDivider,
  TableIconLink,
} from '@/components/ui/icon-action';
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
import { cn } from '@/lib/utils';
import {
  useBatchRetryReviewJobs,
  useCancelReviewJob,
  useDeleteReviewJob,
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

const STAGE_LABELS: Record<string, string> = {
  configuration: '配置校验',
  git: 'Git 准备',
  ocr_configuration: 'OCR 配置',
  preflight: '范围预检',
  preview: '范围预览',
  review: '模型评审',
  validation: '结果校验',
};

function shortCreatedAt(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleString('zh-CN', {
    ...(sameYear ? {} : { year: 'numeric' }),
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function localDateRangeToUtc(dateStr: string): {
  since: string;
  until: string;
} {
  const [y, m, d] = dateStr.split('-').map(Number);
  const start = new Date(y ?? 2026, (m ?? 1) - 1, d ?? 1, 0, 0, 0, 0);
  const end = new Date(y ?? 2026, (m ?? 1) - 1, d ?? 1, 23, 59, 59, 999);
  return { since: start.toISOString(), until: end.toISOString() };
}

function parseDateFromIso(value: string | null): string {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function buildSearchParams(params: URLSearchParams): TaskSearchQueryParams {
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = Math.min(
    100,
    Math.max(10, Number(params.get('page_size')) || 25),
  );
  const repoId = params.get('repository_id');
  const eventId = params.get('event_id');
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

  const result: TaskSearchQueryParams & { event_id?: number } = {
    page,
    page_size: pageSize,
    ...(repoId && /^\d+$/.test(repoId)
      ? { repository_id: Number(repoId) }
      : {}),
    ...(eventId && /^\d+$/.test(eventId) ? { event_id: Number(eventId) } : {}),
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
  return result;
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
  const [refError, setRefError] = useState<string | null>(null);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(() =>
    Boolean(searchParams.get('since') || searchParams.get('until')),
  );

  const [refDraft, setRefDraft] = useState(() => {
    const mr = searchParams.get('mr_iid');
    if (mr) return `!${mr}`;
    return searchParams.get('sha') ?? '';
  });
  const [createdDateDraft, setCreatedDateDraft] = useState(() =>
    parseDateFromIso(searchParams.get('since')),
  );

  const queryParams = useMemo(
    () => buildSearchParams(searchParams),
    [searchParams],
  );

  const jobsQuery = useQuery(reviewJobsSearchQuery(queryParams));
  const repositoriesQuery = useQuery(reviewJobsRepositoriesQuery());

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
    const rawRef = refDraft.trim();
    if (rawRef) {
      const mrMatch = /^!?(\d+)$/.exec(rawRef);
      const shaMatch = /^[0-9a-fA-F]{4,40}$/.test(rawRef);
      if (!mrMatch && !shaMatch) {
        setRefError('请输入 MR 编号（如 !128）或 4–40 位提交 SHA');
        return;
      }
    }
    setRefError(null);
    updateUrl((next) => {
      next.delete('page');
      next.delete('mr_iid');
      next.delete('sha');
      if (rawRef) {
        const mrMatch = /^!?(\d+)$/.exec(rawRef);
        if (mrMatch?.[1]) next.set('mr_iid', mrMatch[1]);
        else next.set('sha', rawRef);
      }
      if (createdDateDraft) {
        const { since, until } = localDateRangeToUtc(createdDateDraft);
        next.set('since', since);
        next.set('until', until);
      } else {
        next.delete('since');
        next.delete('until');
      }
    });
  }

  function resetAllFilters() {
    setRefDraft('');
    setCreatedDateDraft('');
    setRefError(null);
    setMoreFiltersOpen(false);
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
  const hasDateFilter = Boolean(
    createdDateDraft || searchParams.get('since') || searchParams.get('until'),
  );

  return (
    <div className="space-y-3 md:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4 md:min-h-[70px] md:items-start md:pb-5">
        <h1 className="text-xl font-bold tracking-tight md:text-2xl">
          评审任务
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <IconAction
            disabled={jobsQuery.isFetching || batchRetryMutation.isPending}
            hint="刷新任务"
            icon={
              <RefreshCw
                className={cn('size-4', jobsQuery.isFetching && 'animate-spin')}
              />
            }
            label="刷新任务"
            onClick={() => void jobsQuery.refetch()}
          />
          {session.canOperate ? (
            <Button
              className="h-10 rounded-md px-4 text-sm"
              disabled={batchRetryMutation.isPending}
              onClick={() => setMrSheetOpen(true)}
              size="default"
            >
              <Plus className="size-4" />
              补触发 MR
            </Button>
          ) : null}
        </div>
      </div>

      <Card className="rounded-xl border-card-border p-3 md:p-[18px]">
        <CardContent className="space-y-3.5">
          {/* 快捷状态槽（左）+ 反馈与门禁快捷组（右） */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-card-border bg-[#f2f4f7] p-[3px]">
              {STATUS_FILTERS.slice(0, 6).map((item) => {
                const isActive = activeStatus === item.value;
                const count = item.value
                  ? statusCounts[item.value]
                  : (statusCounts.total ?? total);
                return (
                  <button
                    aria-pressed={isActive}
                    className={cn(
                      'inline-flex h-7 shrink-0 items-center rounded-[6px] px-2.5 text-[13px] whitespace-nowrap transition-colors',
                      isActive
                        ? 'bg-surface font-semibold text-accent shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                        : 'font-medium text-muted hover:bg-surface/55 hover:text-foreground',
                    )}
                    disabled={batchRetryMutation.isPending}
                    key={item.value || 'all'}
                    onClick={() => applyStatus(item.value)}
                    type="button"
                  >
                    <span>{item.label}</span>
                    <span
                      className={cn(
                        'ml-[5px] text-xs tabular-nums',
                        isActive ? 'text-accent opacity-90' : 'opacity-70',
                      )}
                    >
                      {count ?? '—'}
                    </span>
                  </button>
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
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ['pending', '待反馈'],
                  ['handled', '已反馈'],
                ] as const
              ).map(([value, label]) => {
                const isActive = activeFeedback === value;
                const count = feedbackCounts[value];
                const isHighlight =
                  value === 'pending' && typeof count === 'number' && count > 0;
                return (
                  <button
                    aria-pressed={isActive}
                    className={cn(
                      'inline-flex h-7 items-center rounded-[6px] px-2.5 text-[13px] transition-colors',
                      isActive
                        ? 'bg-accent-soft font-semibold text-accent-text'
                        : isHighlight
                          ? 'font-medium text-accent hover:bg-accent-soft/60'
                          : 'font-medium text-muted hover:bg-surface-subtle hover:text-foreground',
                    )}
                    disabled={batchRetryMutation.isPending}
                    key={value}
                    onClick={() => toggleFeedbackState(value)}
                    type="button"
                  >
                    <span>{label}</span>
                    <span className="ml-1 text-xs tabular-nums opacity-85">
                      {count ?? '—'}
                    </span>
                  </button>
                );
              })}

              <span aria-hidden="true" className="mx-1 text-xs text-[#e2e6ec]">
                |
              </span>

              <button
                aria-pressed={activeStatus === 'gate_blocked'}
                className={cn(
                  'inline-flex h-7 items-center rounded-[6px] px-2.5 text-[13px] transition-colors',
                  activeStatus === 'gate_blocked'
                    ? 'bg-danger-soft font-semibold text-danger ring-1 ring-danger-border'
                    : gateBlockedCount > 0
                      ? 'bg-danger-soft font-medium text-danger hover:bg-[#ffebe8]'
                      : 'font-medium text-muted hover:bg-surface-subtle hover:text-foreground',
                )}
                disabled={batchRetryMutation.isPending}
                onClick={toggleGateBlocked}
                type="button"
              >
                <span>门禁阻断</span>
                <span className="ml-1 text-xs tabular-nums">
                  {gateBlockedCount}
                </span>
              </button>
            </div>
          </div>

          {/* 紧凑组合筛选栏 */}
          <form className="space-y-2" onSubmit={applyTextFilters}>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-[224px]">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle"
                />
                <Input
                  aria-label="MR 编号或提交 SHA"
                  className="h-9 rounded-[7px] bg-surface pr-7 pl-8 text-[13px]"
                  onChange={(e) => {
                    setRefDraft(e.target.value);
                    if (refError) setRefError(null);
                  }}
                  placeholder="MR 编号或提交 SHA"
                  value={refDraft}
                />
                {refDraft ? (
                  <button
                    aria-label="清空 MR 或 SHA 输入"
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-subtle hover:text-foreground"
                    onClick={() => {
                      setRefDraft('');
                      setRefError(null);
                    }}
                    type="button"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>

              <select
                aria-label="项目筛选"
                className="h-9 w-full rounded-[7px] border border-input bg-surface px-2.5 text-[13px] text-foreground outline-none focus:border-accent sm:w-[170px]"
                onChange={(e) =>
                  updateUrl((next) => {
                    next.delete('page');
                    if (e.target.value)
                      next.set('repository_id', e.target.value);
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

              <select
                aria-label="来源筛选"
                className="h-9 w-full rounded-[7px] border border-input bg-surface px-2.5 text-[13px] text-foreground outline-none focus:border-accent sm:w-[140px]"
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

              <CommitAuthorSelect
                className="h-9 w-full rounded-[7px] text-[13px] sm:w-[158px]"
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

              <Button
                aria-expanded={moreFiltersOpen}
                className="h-9 shrink-0 rounded-[7px] px-3 text-[13px] font-medium"
                onClick={() => setMoreFiltersOpen((open) => !open)}
                size="sm"
                type="button"
                variant="outline"
              >
                <SlidersHorizontal className="size-3.5" />
                <span>更多筛选{hasDateFilter ? ' · 1' : ''}</span>
              </Button>

              <div className="ml-auto flex items-center gap-2">
                <Button
                  className="h-9 rounded-[7px] px-4 text-[13px]"
                  size="sm"
                  type="submit"
                >
                  查询
                </Button>
                <Button
                  aria-label="清空筛选"
                  className="h-9 px-2 text-[13px]"
                  onClick={resetAllFilters}
                  size="sm"
                  type="button"
                  variant="link"
                >
                  重置
                </Button>
              </div>
            </div>

            {refError ? (
              <p className="text-xs text-danger" role="alert">
                {refError}
              </p>
            ) : null}

            {moreFiltersOpen ? (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <label
                    className="text-xs text-muted"
                    htmlFor="jobs-created-date"
                  >
                    创建日期
                  </label>
                  <Input
                    className="h-9 w-[180px] rounded-[7px] text-[13px]"
                    id="jobs-created-date"
                    onChange={(e) => {
                      const val = e.target.value;
                      setCreatedDateDraft(val);
                      updateUrl((next) => {
                        next.delete('page');
                        if (val) {
                          const { since, until } = localDateRangeToUtc(val);
                          next.set('since', since);
                          next.set('until', until);
                        } else {
                          next.delete('since');
                          next.delete('until');
                        }
                      });
                    }}
                    type="date"
                    value={createdDateDraft}
                  />
                </div>
              </div>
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
            const eventVal = searchParams.get('event_id');
            if (eventVal) {
              chips.push({
                key: 'event_id',
                label: '合并事件',
                value: `#${eventVal}`,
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
              chips.push({
                key: 'since',
                label: '创建日期',
                value: parseDateFromIso(sinceVal) || sinceVal,
              });
            }
            if (chips.length === 0) return null;
            return (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {chips.map((chip) => (
                  <span
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-subtle px-2 py-0.5 text-foreground"
                    key={chip.key}
                  >
                    {chip.label}：{chip.value}
                    <button
                      aria-label={`清除${chip.label}筛选`}
                      className="text-muted hover:text-foreground"
                      onClick={() =>
                        updateUrl((next) => {
                          next.delete(chip.key);
                          if (chip.key === 'since') {
                            next.delete('until');
                            setCreatedDateDraft('');
                          }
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
              <Table className="md:min-w-[1020px] md:table-fixed">
                <TableHeader>
                  <TableRow>
                    {session.canOperate ? (
                      <TableHead className="w-10 md:w-[42px]">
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
                    <TableHead className="hidden w-[22%] md:table-cell">
                      任务 / 目标分支
                    </TableHead>
                    <TableHead className="hidden w-[13%] md:table-cell">
                      提交人
                    </TableHead>
                    <TableHead className="hidden w-[15%] md:table-cell">
                      评审状态
                    </TableHead>
                    <TableHead className="hidden w-[19%] md:table-cell">
                      发现与反馈
                    </TableHead>
                    <TableHead className="hidden w-[11%] md:table-cell">
                      飞书
                    </TableHead>
                    <TableHead className="hidden w-[12%] md:table-cell">
                      创建 / 执行
                    </TableHead>
                    <TableHead
                      className={cn(
                        'sticky right-0 hidden bg-[#fafafa] text-left shadow-[-5px_0_7px_-7px_#d9d9d9] md:table-cell',
                        session.canDelete ? 'w-[96px]' : 'w-[64px]',
                      )}
                    >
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
                    const isBlocked = gateDecision.startsWith('blocked_');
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
                    const firstQueueSec = timingObj?.first_queue_seconds;
                    const recoveryCount = Number(
                      rec.recovery_execution_count ?? 0,
                    );
                    const activeRecoveryStatus =
                      typeof rec.active_recovery_status === 'string'
                        ? rec.active_recovery_status
                        : null;
                    const failureStage =
                      typeof rec.failure_stage === 'string'
                        ? rec.failure_stage
                        : null;
                    const jobReason =
                      typeof rec.reason === 'string' ? rec.reason : null;
                    const attemptsCount = job.attempts ?? 1;
                    const recoveryFailed = Number(
                      rec.recovery_delivery_failed_count ?? 0,
                    );
                    const isMrSource =
                      job.source !== 'push' &&
                      typeof job.mr_iid === 'number' &&
                      job.mr_iid > 0;
                    const mrSourcePrefix =
                      job.source === 'premerge' ? '合并前 MR' : '合并后 MR';
                    const taskSourceText = isMrSource
                      ? `${mrSourcePrefix} !${job.mr_iid}${job.target_branch ? ` · ${job.target_branch}` : ''}`
                      : `Push${job.target_branch ? ` · ${job.target_branch}` : ''}${job.commit_sha ? ` · ${job.commit_sha.slice(0, 8)}` : ''}`;

                    const dotColor = isBlocked
                      ? 'bg-[#ff4d4f]'
                      : status === 'complete' || status === 'succeeded'
                        ? 'bg-[#22c55e]'
                        : status === 'running'
                          ? 'bg-accent'
                          : status === 'partial'
                            ? 'bg-[#faad14]'
                            : status === 'failed'
                              ? 'bg-[#ff4d4f]'
                              : 'bg-[#9ca3af]';
                    const statusTextClass = isBlocked
                      ? 'font-semibold text-danger'
                      : status === 'complete' || status === 'succeeded'
                        ? 'text-foreground'
                        : status === 'running'
                          ? 'text-accent-text'
                          : status === 'partial'
                            ? 'font-semibold text-warning'
                            : status === 'failed'
                              ? 'font-semibold text-danger'
                              : 'text-muted';
                    const secondaryStatusLine = isBlocked
                      ? statusMeta.label
                      : [
                          gateDecision === 'pass' ? '门禁放行' : '',
                          status === 'partial' ? '覆盖不完整' : '',
                        ]
                          .filter(Boolean)
                          .join(' · ');

                    const deleteDisabled =
                      !isTerminal ||
                      Boolean(job.active_recovery_id) ||
                      batchRetryMutation.isPending;
                    const deleteTooltip = !TERMINAL_STATUSES.has(status)
                      ? '请先取消任务或等待执行结束'
                      : job.active_recovery_id || batchRetryMutation.isPending
                        ? '请等待当前操作或补审结束'
                        : '删除任务';

                    return (
                      <TableRow
                        className={cn(
                          'cursor-pointer',
                          isBlocked &&
                            'bg-[#fff9f8] hover:bg-[#fff2f0] [&>td:first-child]:shadow-[inset_3px_0_0_#ff4d4f]',
                        )}
                        key={job.id}
                        onClick={() => router.push(detailHref(job.id))}
                      >
                        {session.canOperate ? (
                          <TableCell
                            className="py-[11px]"
                            onClick={(e) => e.stopPropagation()}
                          >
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
                          <p className="text-xs text-muted">{taskSourceText}</p>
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
                                {attemptsCount} 次
                              </dd>
                              <dt>飞书</dt>
                              <dd>{deliveryMeta?.label ?? '未创建'}</dd>
                              <dt>创建时间</dt>
                              <dd>
                                {shortCreatedAt(
                                  job.created_at ?? job.finished_at,
                                )}
                              </dd>
                            </dl>
                          </details>
                          <div className="flex items-center justify-between border-t border-border pt-2">
                            <TableIconActions>
                              <TableIconLink
                                hint="查看详情"
                                href={detailHref(job.id)}
                                icon={<Eye className="size-[15px]" />}
                                label={`查看任务 ${job.id} 详情`}
                                tone="primary"
                              />
                              {session.canDelete && isTerminal ? (
                                <>
                                  <TableIconDivider />
                                  <TableIconButton
                                    hint="删除任务"
                                    icon={<Trash2 className="size-[15px]" />}
                                    label={`删除任务 ${job.id}`}
                                    onClick={() => setDeleteTarget(job)}
                                    tone="danger"
                                  />
                                </>
                              ) : null}
                            </TableIconActions>
                            {session.canOperate && isActive ? (
                              <button
                                className="text-xs text-muted hover:underline"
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

                        {/* 列 1：任务 / 目标分支 */}
                        <TableCell className="hidden py-[11px] md:table-cell">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <Link
                              className="flex min-w-0 items-center gap-1.5 truncate text-[13px] font-medium hover:underline"
                              href={detailHref(job.id)}
                              onClick={(e) => e.stopPropagation()}
                              title={`#${job.id} ${repoLabel}`}
                            >
                              <span className="shrink-0 font-mono text-muted">
                                #{job.id}
                              </span>
                              <span className="truncate font-semibold text-accent">
                                {repoLabel}
                              </span>
                            </Link>
                            {isMrSource ? (
                              <span className="shrink-0 rounded bg-[#f2f4f7] px-[5px] font-mono text-[11px] leading-[18px] text-muted">
                                !{job.mr_iid}
                              </span>
                            ) : null}
                            {job.superseded ? (
                              <Badge className="shrink-0" variant="outline">
                                已失效
                              </Badge>
                            ) : null}
                          </div>
                          <div
                            className="mt-0.5 flex min-w-0 items-center truncate text-xs text-muted"
                            title={taskSourceText}
                          >
                            {isMrSource ? (
                              <>
                                <span className="shrink-0">
                                  {mrSourcePrefix}
                                </span>
                                {job.target_branch ? (
                                  <span className="ml-2 inline-flex min-w-0 items-center gap-1 truncate font-mono">
                                    <GitBranch
                                      aria-hidden="true"
                                      className="size-[11px] shrink-0 text-subtle"
                                    />
                                    <span className="truncate">
                                      {job.target_branch}
                                    </span>
                                  </span>
                                ) : null}
                              </>
                            ) : (
                              <span className="truncate font-mono">
                                {taskSourceText}
                              </span>
                            )}
                          </div>
                        </TableCell>

                        {/* 列 2：提交人 */}
                        <TableCell
                          className="hidden truncate py-[11px] text-[13px] md:table-cell"
                          title={job.commit_author || '未记录'}
                        >
                          {job.commit_author ? (
                            <span className="text-foreground">
                              {job.commit_author}
                            </span>
                          ) : (
                            <span className="text-subtle">未记录</span>
                          )}
                        </TableCell>

                        {/* 列 3：评审状态（统一圆点 + 次行 pl-3 对齐） */}
                        <TableCell className="hidden py-[11px] md:table-cell">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 text-[13px]">
                              <span
                                aria-hidden="true"
                                className={cn(
                                  'size-1.5 shrink-0 rounded-full',
                                  dotColor,
                                )}
                              />
                              <span className={cn('truncate', statusTextClass)}>
                                {isBlocked ? '门禁阻断' : statusMeta.label}
                              </span>
                            </div>
                            {secondaryStatusLine ? (
                              <div className="truncate pl-3 text-xs text-subtle">
                                {secondaryStatusLine}
                              </div>
                            ) : null}
                            {!isBlocked && gateDecision === 'overridden' ? (
                              <div className="pl-3">
                                <Badge variant="warning">人工放行</Badge>
                              </div>
                            ) : null}
                            {job.active_recovery_id ? (
                              <div className="truncate pl-3 text-xs text-accent">
                                {activeRecoveryStatus === 'running'
                                  ? '补审运行中'
                                  : '补审排队中'}
                              </div>
                            ) : null}
                          </div>
                        </TableCell>

                        {/* 列 4：发现与反馈 */}
                        <TableCell className="hidden py-[11px] text-xs md:table-cell">
                          <TaskIssueSummary job={job} />
                        </TableCell>

                        {/* 列 5：飞书 */}
                        <TableCell className="hidden py-[11px] text-[13px] md:table-cell">
                          {!notifyStatus ? (
                            <span className="inline-flex items-center gap-1.5 text-subtle">
                              <span
                                aria-hidden="true"
                                className="size-1.5 shrink-0 rounded-full bg-[#d1d5db]"
                              />
                              <span>未创建</span>
                            </span>
                          ) : notifyStatus === 'sent' ? (
                            <span className="inline-flex items-center gap-1.5 text-foreground">
                              <span
                                aria-hidden="true"
                                className="size-1.5 shrink-0 rounded-full bg-[#22c55e]"
                              />
                              <span>已发送</span>
                            </span>
                          ) : notifyStatus === 'pending' ||
                            notifyStatus === 'sending' ||
                            notifyStatus === 'queued' ? (
                            <span className="inline-flex items-center gap-1.5 text-accent-text">
                              <span
                                aria-hidden="true"
                                className="size-1.5 shrink-0 rounded-full bg-accent"
                              />
                              <span>{deliveryMeta?.label ?? notifyStatus}</span>
                            </span>
                          ) : (
                            <Badge
                              variant={deliveryMeta?.variant ?? 'secondary'}
                            >
                              {deliveryMeta?.label ?? notifyStatus}
                            </Badge>
                          )}
                          {recoveryFailed > 0 ? (
                            <div className="mt-0.5 pl-3 text-xs text-danger">
                              补充通知失败 {recoveryFailed} 条
                            </div>
                          ) : null}
                        </TableCell>

                        {/* 列 6：创建 / 执行 */}
                        <TableCell className="hidden py-[11px] md:table-cell">
                          <div className="text-[13px] text-foreground tabular-nums">
                            {shortCreatedAt(job.created_at ?? job.finished_at)}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-subtle">
                            {status === 'running' ? (
                              <span className="truncate">
                                {failureStage
                                  ? `${STAGE_LABELS[failureStage] ?? failureStage} · `
                                  : ''}
                                {typeof durationSec === 'number'
                                  ? `已开始 ${formatDurationCompact(durationSec)}`
                                  : '开始时间待核对'}
                              </span>
                            ) : status === 'queued' ? (
                              <span className="truncate">
                                {attemptsCount <= 1 &&
                                typeof firstQueueSec === 'number'
                                  ? `已排队 ${formatDurationCompact(firstQueueSec)}`
                                  : jobReason || '等待 Worker 领取'}
                              </span>
                            ) : (
                              <div className="space-y-1">
                                <div className="tabular-nums">
                                  {formatDurationCompact(durationSec)}
                                </div>
                                {attemptsCount > 1 || recoveryCount > 0 ? (
                                  <div className="flex flex-wrap items-center gap-1">
                                    {attemptsCount > 1 ? (
                                      <Badge
                                        className="px-1 py-0 text-[10.5px]"
                                        variant="warning"
                                      >
                                        重试 {attemptsCount} 次
                                      </Badge>
                                    ) : null}
                                    {recoveryCount > 0 ? (
                                      <Badge
                                        className="px-1 py-0 text-[10.5px]"
                                        variant="default"
                                      >
                                        补审 {recoveryCount} 次
                                      </Badge>
                                    ) : null}
                                  </div>
                                ) : null}
                              </div>
                            )}
                          </div>
                        </TableCell>

                        {/* 列 7：统一 30×30 图标操作（右置 sticky） */}
                        <TableCell
                          className={cn(
                            'sticky right-0 hidden py-[11px] text-left shadow-[-5px_0_7px_-7px_#d9d9d9] md:table-cell',
                            isBlocked ? 'bg-[#fff9f8]' : 'bg-surface',
                          )}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <TableIconActions>
                            <TableIconLink
                              hint="查看详情"
                              href={detailHref(job.id)}
                              icon={<Eye className="size-[15px]" />}
                              label={`查看任务 ${job.id} 详情`}
                              tone="primary"
                            />
                            {session.canDelete ? (
                              <>
                                <TableIconDivider />
                                <TableIconButton
                                  disabled={deleteDisabled}
                                  hint={deleteTooltip}
                                  icon={<Trash2 className="size-[15px]" />}
                                  label={`删除任务 ${job.id}`}
                                  onClick={() => setDeleteTarget(job)}
                                  tone="danger"
                                />
                              </>
                            ) : null}
                          </TableIconActions>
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
        canBatchById={session.canDelete}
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
