'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw, RotateCcw, Search, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { ReviewWorkbenchNav } from '@/components/layout/review-workbench-nav';
import { ListPagination } from '@/components/shared/list-pagination';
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
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import {
  StackedTableCell,
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useFullReviewEventMutation,
  useRetryEventMutation,
} from '../api/mutations';
import {
  type EventSearchParams,
  eventsRepositoriesQuery,
  eventsSearchQuery,
} from '../api/queries';

const STATUS_TABS = [
  { value: '', label: '全部' },
  { value: 'queued', label: '排队中' },
  { value: 'running', label: '处理中' },
  { value: 'done', label: '已处理' },
  { value: 'needs_attention', label: '需要处理' },
] as const;

const EVENT_STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '处理中',
  done: '已处理',
  processed: '已处理',
  needs_attention: '需要处理',
  failed: '失败',
  skipped: '已跳过',
};

function eventDetails(item: Record<string, unknown>) {
  const status = String(item.status ?? 'unknown');
  const timestamp = String(item.created_at ?? '');
  const date = new Date(
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(timestamp)
      ? `${timestamp.replace(' ', 'T')}Z`
      : timestamp,
  );
  const mrIid = Number(item.mr_iid ?? 0);
  return {
    id: Number(item.id),
    repository: String(item.repository_name ?? '—'),
    request: mrIid > 0 ? `MR !${mrIid}` : '目标分支 Push',
    sha: String(item.merge_sha ?? item.squash_sha ?? item.commit_sha ?? ''),
    status,
    label: EVENT_STATUS_LABELS[status] ?? status,
    needsAttention:
      ['needs_attention', 'failed'].includes(status) ||
      Boolean(item.needs_attention),
    attempts: Number(item.attempts ?? 0),
    jobCount: Number(item.job_count ?? (item.latest_job_id ? 1 : 0)),
    latestJobId: Number(item.latest_job_id ?? 0),
    createdAt: Number.isNaN(date.getTime())
      ? '—'
      : new Intl.DateTimeFormat('en-US', {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        })
          .format(date)
          .replace(',', ''),
    error: typeof item.error === 'string' ? item.error : '',
  };
}

function eventDateBound(day: string, end = false) {
  return new Date(`${day}T${end ? '23:59' : '00:00'}:00`).toISOString();
}

function parseParams(params: URLSearchParams): EventSearchParams {
  const repoId = params.get('repository_id');
  const mrIid = params.get('mr_iid');
  const status = params.get('status');
  const since = params.get('since');
  const until = params.get('until');
  const actionable = params.get('actionable_only') === 'true';

  return {
    page: Math.max(1, Number(params.get('page')) || 1),
    page_size: Math.min(
      100,
      Math.max(10, Number(params.get('page_size')) || 25),
    ),
    ...(repoId && /^\d+$/.test(repoId)
      ? { repository_id: Number(repoId) }
      : {}),
    ...(mrIid && /^\d+$/.test(mrIid) ? { mr_iid: Number(mrIid) } : {}),
    ...(status ? { status: status as EventSearchParams['status'] } : {}),
    ...(since ? { since } : {}),
    ...(until ? { until } : {}),
    ...(actionable ? { actionable_only: true } : {}),
  };
}

/** 合并事件记录表：接入服务端 /api/event-search、URL 同步、快捷状态计数与二次确认重试。 */
export function EventsTable() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();

  const [mrDraft, setMrDraft] = useState(searchParams.get('mr_iid') ?? '');
  const dateDraft = (name: string) => {
    const value = searchParams.get(name);
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
      .toISOString()
      .slice(0, 10);
  };
  const [sinceDraft, setSinceDraft] = useState(() => dateDraft('since'));
  const [untilDraft, setUntilDraft] = useState(() => dateDraft('until'));
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    kind: 'retry' | 'full';
    id: number;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const queryParams = useMemo(() => parseParams(searchParams), [searchParams]);
  const eventsQuery = useQuery(eventsSearchQuery(queryParams));
  const repositoriesQuery = useQuery(eventsRepositoriesQuery());
  const retryEvent = useRetryEventMutation();
  const fullReviewEvent = useFullReviewEventMutation();

  const items = eventsQuery.data?.items ?? [];
  const total = eventsQuery.data?.total ?? 0;
  const page = eventsQuery.data?.page ?? queryParams.page ?? 1;
  const pageSize = eventsQuery.data?.page_size ?? queryParams.page_size ?? 25;
  const selectedItem = items.find((item) => Number(item.id) === selectedId);
  const selected = selectedItem ? eventDetails(selectedItem) : null;
  const counts = eventsQuery.data?.status_counts ?? {};
  const repositories = repositoriesQuery.data ?? [];

  function updateUrl(mutator: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(searchParams.toString());
    mutator(next);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  async function executeConfirmedAction() {
    if (!confirmAction) return;
    const { kind, id } = confirmAction;
    setConfirmAction(null);
    setNotice(null);
    setErrorMsg(null);
    try {
      if (kind === 'retry') {
        await retryEvent.mutateAsync(id);
        setNotice(`已提交事件 #${id} 重试`);
      } else {
        await fullReviewEvent.mutateAsync(id);
        setNotice(`已对事件 #${id} 发起完整重审`);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : kind === 'retry'
            ? '重试事件失败'
            : '发起完整重审失败',
      );
    }
  }

  const activeStatus = searchParams.get('status') ?? '';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">合并事件</h1>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href="/jobs">去任务页补审 MR</Link>
          </Button>
          <Button
            aria-label="刷新事件"
            disabled={eventsQuery.isFetching}
            onClick={() => void eventsQuery.refetch()}
            size="sm"
            variant="outline"
          >
            <RefreshCw
              className={`size-3.5 ${eventsQuery.isFetching ? 'animate-spin' : ''}`}
            />
          </Button>
        </div>
      </div>

      <ReviewWorkbenchNav current="/events" />

      {notice ? (
        <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
          {notice}
        </div>
      ) : null}
      {errorMsg ? (
        <div
          className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {errorMsg}
        </div>
      ) : null}

      <Card>
        <CardContent className="space-y-4 pt-5">
          <div className="flex flex-wrap items-center gap-1.5 rounded-md bg-secondary p-1">
            {STATUS_TABS.map((tab) => {
              const count = tab.value
                ? (counts[tab.value] ?? 0)
                : (counts.all ?? counts.total ?? total);
              return (
                <Button
                  aria-pressed={activeStatus === tab.value}
                  key={tab.value || 'all'}
                  onClick={() =>
                    updateUrl((next) => {
                      next.delete('page');
                      if (tab.value) next.set('status', tab.value);
                      else next.delete('status');
                    })
                  }
                  size="sm"
                  variant={activeStatus === tab.value ? 'default' : 'ghost'}
                >
                  {tab.label}
                  {count !== undefined ? (
                    <span className="ml-1.5 rounded bg-black/10 px-1 text-[11px]">
                      {count}
                    </span>
                  ) : null}
                </Button>
              );
            })}
          </div>

          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              updateUrl((next) => {
                next.delete('page');
                if (mrDraft.trim()) next.set('mr_iid', mrDraft.trim());
                else next.delete('mr_iid');
                if (sinceDraft) next.set('since', eventDateBound(sinceDraft));
                else next.delete('since');
                if (untilDraft)
                  next.set('until', eventDateBound(untilDraft, true));
                else next.delete('until');
              });
            }}
          >
            <select
              aria-label="项目筛选"
              className="h-10 w-full rounded-md border border-input bg-surface px-2.5 text-sm sm:w-auto sm:max-w-48"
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

            <Input
              aria-label="MR 编号"
              className="h-10 w-full rounded-md border-input bg-surface text-sm sm:w-44"
              onChange={(e) => setMrDraft(e.target.value)}
              placeholder="MR IID"
              value={mrDraft}
            />

            <Input
              aria-label="接收日期从"
              max={untilDraft || undefined}
              className="h-10 min-w-0 basis-[calc(50%-0.5rem)] rounded-md border-input bg-surface text-sm sm:w-34 sm:basis-auto"
              onChange={(e) => setSinceDraft(e.target.value)}
              type="date"
              value={sinceDraft}
            />

            <Input
              aria-label="接收日期至"
              min={sinceDraft || undefined}
              className="h-10 min-w-0 basis-[calc(50%-0.5rem)] rounded-md border-input bg-surface text-sm sm:w-34 sm:basis-auto"
              onChange={(e) => setUntilDraft(e.target.value)}
              type="date"
              value={untilDraft}
            />

            {searchParams.get('actionable_only') === 'true' ? (
              <label className="flex items-center gap-1.5 text-xs text-muted">
                <input
                  checked={searchParams.get('actionable_only') === 'true'}
                  onChange={(e) =>
                    updateUrl((next) => {
                      next.delete('page');
                      if (e.target.checked) next.set('actionable_only', 'true');
                      else next.delete('actionable_only');
                    })
                  }
                  type="checkbox"
                />
                仅看需人工介入
              </label>
            ) : null}

            <Button size="sm" type="submit">
              <Search className="size-4" />
              查询
            </Button>
            <Button
              onClick={() => {
                setMrDraft('');
                setSinceDraft('');
                setUntilDraft('');
                router.replace(pathname, { scroll: false });
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              清空
            </Button>
          </form>

          {(() => {
            const chips: Array<{ key: string; label: string; value: string }> =
              [];
            const repoVal = searchParams.get('repository_id');
            if (repoVal) {
              const name =
                repositories.find((r) => String(r.id) === repoVal)?.name ??
                `#${repoVal}`;
              chips.push({ key: 'repository_id', label: '项目', value: name });
            }
            const mrVal = searchParams.get('mr_iid');
            if (mrVal)
              chips.push({ key: 'mr_iid', label: 'MR', value: `!${mrVal}` });
            const sinceVal = searchParams.get('since');
            if (sinceVal)
              chips.push({ key: 'since', label: '起始', value: sinceVal });
            const untilVal = searchParams.get('until');
            if (untilVal)
              chips.push({ key: 'until', label: '结束', value: untilVal });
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

          {eventsQuery.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : eventsQuery.isError ? (
            <p className="py-8 text-center text-sm text-danger" role="alert">
              读取事件记录失败。
            </p>
          ) : items.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted">
              暂无符合条件的事件记录。
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table className="block md:table" aria-label="合并事件列表">
                <TableHeader className="hidden md:table-header-group">
                  <TableRow className="bg-secondary">
                    <TableHead>项目 / MR</TableHead>
                    <TableHead>提交范围</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>关联任务</TableHead>
                    <TableHead>接收时间</TableHead>
                    <TableHead>诊断与操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="block md:table-row-group">
                  {items.map((item) => {
                    const event = eventDetails(item);
                    return (
                      <TableRow
                        className="block py-2 md:table-row md:py-0"
                        key={event.id}
                      >
                        <StackedTableCell label="项目 / MR">
                          <div className="font-medium">{event.repository}</div>
                          <div className="mt-1 text-xs text-muted">
                            {event.request} · 事件 #{event.id}
                          </div>
                        </StackedTableCell>
                        <StackedTableCell
                          label="提交范围"
                          className="font-mono text-xs"
                        >
                          {event.sha ? event.sha.slice(0, 12) : '—'}
                        </StackedTableCell>
                        <StackedTableCell label="状态">
                          <Badge
                            variant={
                              event.needsAttention ? 'destructive' : 'secondary'
                            }
                          >
                            {event.label}
                          </Badge>
                          <div className="mt-1 text-xs text-muted">
                            尝试 {event.attempts} 次
                          </div>
                        </StackedTableCell>
                        <StackedTableCell label="关联任务" className="text-xs">
                          <div>{event.jobCount} 个任务</div>
                          {event.latestJobId ? (
                            <Link
                              className="text-accent hover:underline"
                              href={`/jobs/${event.latestJobId}`}
                            >
                              最新任务 #{event.latestJobId}
                            </Link>
                          ) : null}
                        </StackedTableCell>
                        <StackedTableCell
                          label="接收时间"
                          className="whitespace-nowrap text-xs"
                        >
                          {event.createdAt}
                        </StackedTableCell>
                        <StackedTableCell
                          label="诊断与操作"
                          className="text-xs"
                        >
                          {event.error ? (
                            <div className="max-w-xs truncate text-danger">
                              {event.error}
                            </div>
                          ) : null}
                          <div className="flex flex-wrap gap-1">
                            <Button
                              onClick={() => setSelectedId(event.id)}
                              size="sm"
                              variant="link"
                            >
                              查看详情
                            </Button>
                            {session.canEdit && event.needsAttention ? (
                              <>
                                <Button
                                  disabled={retryEvent.isPending}
                                  onClick={() =>
                                    setConfirmAction({
                                      kind: 'retry',
                                      id: event.id,
                                    })
                                  }
                                  size="sm"
                                  variant="outline"
                                >
                                  <RotateCcw className="size-3" />
                                  重试
                                </Button>
                                <Button
                                  disabled={fullReviewEvent.isPending}
                                  onClick={() =>
                                    setConfirmAction({
                                      kind: 'full',
                                      id: event.id,
                                    })
                                  }
                                  size="sm"
                                  variant="outline"
                                >
                                  完整重审
                                </Button>
                              </>
                            ) : null}
                          </div>
                        </StackedTableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          <ListPagination
            disabled={eventsQuery.isPending || eventsQuery.isError}
            label="事件分页"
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
            total={eventsQuery.data?.total}
          />
        </CardContent>
      </Card>

      <Sheet
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
      >
        {selected ? (
          <SheetContent
            aria-describedby={undefined}
            className="w-full max-w-[378px]"
          >
            <SheetHeader className="border-b border-border pb-4">
              <SheetTitle>事件 #{selected.id}</SheetTitle>
            </SheetHeader>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">{selected.repository}</h2>
              <Badge
                variant={selected.needsAttention ? 'destructive' : 'secondary'}
              >
                {selected.label}
              </Badge>
            </div>
            <dl className="text-sm">
              {[
                ['关联请求', selected.request],
                ['接收时间', selected.createdAt],
                ['处理尝试', `${selected.attempts} 次`],
                [
                  '最近任务',
                  selected.latestJobId ? (
                    <Link
                      className="text-accent hover:underline"
                      href={`/jobs/${selected.latestJobId}`}
                      key="latest-job"
                    >
                      任务 #{selected.latestJobId}
                    </Link>
                  ) : (
                    '—'
                  ),
                ],
                ['诊断记录', selected.error || '无诊断记录'],
              ].map(([label, value]) => (
                <div
                  className="grid grid-cols-[5.5rem_1fr] gap-1 border-b border-border py-2"
                  key={String(label)}
                >
                  <dt className="text-muted">{label}</dt>
                  <dd className="break-words">{value}</dd>
                </div>
              ))}
            </dl>
          </SheetContent>
        ) : null}
      </Sheet>

      <Dialog
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
        open={Boolean(confirmAction)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirmAction?.kind === 'full'
                ? `确认对事件 #${confirmAction.id} 触发完整重审？`
                : `确认重试处理事件 #${confirmAction?.id}？`}
            </DialogTitle>
            <DialogDescription>
              {confirmAction?.kind === 'full'
                ? '将重新拉取 diff 并调用模型进行完整代码评审，可能产生模型调用费用。'
                : '将重新排队处理该事件并尝试恢复中断流程。'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setConfirmAction(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={retryEvent.isPending || fullReviewEvent.isPending}
              onClick={() => void executeConfirmedAction()}
              type="button"
            >
              确认执行
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
