'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
  { value: 'done', label: '已完成' },
  { value: 'needs_attention', label: '需关注' },
] as const;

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
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const counts = eventsQuery.data?.status_counts ?? {};
  const repositories = repositoriesQuery.data ?? [];

  function updateUrl(mutator: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(searchParams.toString());
    mutator(next);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  async function handleRetry(id: number) {
    if (!window.confirm(`确认重试处理事件 #${id}？`)) return;
    setNotice(null);
    setErrorMsg(null);
    try {
      await retryEvent.mutateAsync(id);
      setNotice(`已提交事件 #${id} 重试`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '重试事件失败');
    }
  }

  async function handleFullReview(id: number) {
    if (
      !window.confirm(
        `确认对事件 #${id} 触发完整重审？将重新拉取 diff 并调用模型。`,
      )
    ) {
      return;
    }
    setNotice(null);
    setErrorMsg(null);
    try {
      await fullReviewEvent.mutateAsync(id);
      setNotice(`已对事件 #${id} 发起完整重审`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '发起完整重审失败');
    }
  }

  const activeStatus = searchParams.get('status') ?? '';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_TABS.map((tab) => {
            const count = tab.value
              ? counts[tab.value]
              : (counts.total ?? total);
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
                variant={activeStatus === tab.value ? 'default' : 'outline'}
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

        <Button
          disabled={eventsQuery.isFetching}
          onClick={() => void eventsQuery.refetch()}
          size="sm"
          variant="outline"
        >
          <RefreshCw
            className={`mr-1.5 size-3.5 ${eventsQuery.isFetching ? 'animate-spin' : ''}`}
          />
          刷新
        </Button>
      </div>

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
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              updateUrl((next) => {
                next.delete('page');
                if (mrDraft.trim()) next.set('mr_iid', mrDraft.trim());
                else next.delete('mr_iid');
              });
            }}
          >
            <select
              aria-label="项目筛选"
              className="h-9 max-w-48 rounded-lg border border-input bg-surface px-2.5 text-xs"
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
              className="h-9 w-28 text-xs"
              onChange={(e) => setMrDraft(e.target.value)}
              placeholder="MR 编号"
              value={mrDraft}
            />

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

            <Button size="sm" type="submit" variant="secondary">
              查询
            </Button>
          </form>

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
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ID</TableHead>
                    <TableHead>项目 / 类型</TableHead>
                    <TableHead>提交 / MR</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>关联任务</TableHead>
                    <TableHead>接收时间</TableHead>
                    <TableHead>诊断</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((ev) => {
                    const id = Number(ev.id ?? 0);
                    const status = String(ev.status ?? 'unknown');
                    const needsAttention =
                      status === 'needs_attention' ||
                      status === 'failed' ||
                      Boolean(ev.needs_attention);
                    const mrIidNum = Number(ev.mr_iid ?? 0);
                    const isMr = mrIidNum > 0;
                    const sha = String(
                      ev.merge_sha ?? ev.squash_sha ?? ev.commit_sha ?? '',
                    );
                    const latestJobId =
                      typeof ev.latest_job_id === 'number' &&
                      ev.latest_job_id > 0
                        ? ev.latest_job_id
                        : null;
                    const createdAt =
                      typeof ev.created_at === 'string' && ev.created_at
                        ? new Date(ev.created_at).toLocaleString('zh-CN')
                        : '—';
                    const errText =
                      typeof ev.error === 'string' ? ev.error : '';
                    return (
                      <TableRow key={id}>
                        <TableCell className="font-mono text-xs">
                          #{id}
                        </TableCell>
                        <TableCell>
                          <div className="font-medium text-foreground">
                            {String(ev.repository_name ?? '—')}
                          </div>
                          <div className="text-xs text-muted">
                            {isMr ? '合并请求 MR' : '目标分支 Push'}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted">
                          {isMr ? `!${mrIidNum} ` : ''}
                          {sha ? sha.slice(0, 8) : '—'}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              status === 'done' || status === 'processed'
                                ? 'success'
                                : needsAttention
                                  ? 'destructive'
                                  : 'secondary'
                            }
                          >
                            {status}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {latestJobId ? (
                            <Link
                              className="text-accent hover:underline"
                              href={`/jobs/${latestJobId}`}
                            >
                              #{latestJobId}
                            </Link>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted">
                          {createdAt}
                        </TableCell>
                        <TableCell className="max-w-xs truncate text-xs text-danger">
                          {errText || <span className="text-muted">—</span>}
                        </TableCell>
                        <TableCell className="text-right">
                          {session.canEdit && needsAttention ? (
                            <div className="flex justify-end gap-1.5">
                              <Button
                                disabled={retryEvent.isPending}
                                onClick={() => void handleRetry(id)}
                                size="sm"
                                variant="outline"
                              >
                                <RotateCcw className="mr-1 size-3" />
                                重试
                              </Button>
                              <Button
                                disabled={fullReviewEvent.isPending}
                                onClick={() => void handleFullReview(id)}
                                size="sm"
                                variant="outline"
                              >
                                完整重审
                              </Button>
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

          <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
            <span>
              共 <strong className="text-foreground">{total}</strong> 条事件 ·
              第 {page} / {totalPages} 页
            </span>
            <div className="flex gap-2">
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
    </div>
  );
}
