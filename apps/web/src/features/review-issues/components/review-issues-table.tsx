'use client';

import { useQuery } from '@tanstack/react-query';
import { GitMerge, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { FindingDescription } from '@/components/shared/finding-description';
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
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { IssueBatchTarget } from '@/lib/legacy-api-client';
import type { IssuesFilterKey, IssueStatusFilter } from '../api/keys';
import {
  useBatchUpdateReviewIssues,
  useMergeReviewIssue,
  useUpdateReviewIssue,
} from '../api/mutations';
import {
  reviewIssueDetailQuery,
  reviewIssuesListQuery,
  reviewIssuesRepositoriesQuery,
} from '../api/queries';
import type { ReviewIssueItem } from '../schema';

const STATUS_TABS: Array<{ value: IssueStatusFilter; label: string }> = [
  { value: 'open', label: '待跟进' },
  { value: 'fixed', label: '已修复' },
  { value: 'ignored', label: '已忽略' },
  { value: 'false_positive', label: '误报' },
  { value: 'merged', label: '已合并' },
  { value: 'all', label: '全部' },
];

const STATUS_LABEL: Record<string, string> = {
  open: '待跟进',
  fixed: '已修复',
  ignored: '已忽略',
  false_positive: '误报',
  merged: '已合并',
};

const SEVERITY_CN: Record<
  string,
  { label: string; variant: 'destructive' | 'warning' | 'secondary' }
> = {
  critical: { label: '严重', variant: 'destructive' },
  high: { label: '高危', variant: 'destructive' },
  medium: { label: '中危', variant: 'warning' },
  low: { label: '低危', variant: 'secondary' },
};

const MUTABLE_STATUSES = new Set([
  'open',
  'fixed',
  'ignored',
  'false_positive',
]);

function parseFilter(params: URLSearchParams): IssuesFilterKey {
  const statusRaw = params.get('status') ?? 'open';
  const status: IssueStatusFilter = [
    'all',
    'open',
    'fixed',
    'ignored',
    'false_positive',
    'merged',
  ].includes(statusRaw)
    ? (statusRaw as IssueStatusFilter)
    : 'open';
  return {
    status,
    severity: params.get('severity') ?? 'all',
    repositoryId: params.get('repository_id') ?? '',
    q: params.get('q') ?? '',
    page: Math.max(1, Number(params.get('page')) || 1),
    pageSize: Math.min(
      100,
      Math.max(10, Number(params.get('page_size')) || 20),
    ),
  };
}

/** 待跟进问题工作台：支持 URL 同步、状态计数、批量流转、结构化抽屉与重复问题合并。 */
export function ReviewIssuesTable() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();

  const filter = useMemo(() => parseFilter(searchParams), [searchParams]);
  const [keywordDraft, setKeywordDraft] = useState(filter.q);
  const [selectedMap, setSelectedMap] = useState<
    Record<number, IssueBatchTarget>
  >({});
  const [detailIssueId, setDetailIssueId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [batchNote, setBatchNote] = useState('');
  const [batchConfirmStatus, setBatchConfirmStatus] = useState<
    'open' | 'fixed' | 'ignored' | 'false_positive' | null
  >(null);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergeConfirmTarget, setMergeConfirmTarget] = useState<number | null>(
    null,
  );
  const [banner, setBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  useEffect(() => {
    const paramId = searchParams.get('issue');
    if (paramId && /^\d+$/.test(paramId)) {
      setDetailIssueId(Number(paramId));
    } else {
      setDetailIssueId(null);
    }
  }, [searchParams]);

  function openIssueDetail(id: number) {
    setDetailIssueId(id);
    const next = new URLSearchParams(searchParams.toString());
    next.set('issue', String(id));
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }

  function closeIssueDetail() {
    setDetailIssueId(null);
    const next = new URLSearchParams(searchParams.toString());
    next.delete('issue');
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  const listQuery = useQuery(reviewIssuesListQuery(filter));
  const repositoriesQuery = useQuery(reviewIssuesRepositoriesQuery());
  const detailQuery = useQuery({
    ...reviewIssueDetailQuery(detailIssueId ?? 0),
    enabled: detailIssueId !== null,
  });

  const updateIssue = useUpdateReviewIssue();
  const batchUpdate = useBatchUpdateReviewIssues();
  const mergeIssue = useMergeReviewIssue();

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / filter.pageSize));
  const counts = listQuery.data?.status_counts ?? listQuery.data?.counts ?? {};
  const repositories = repositoriesQuery.data ?? [];

  const mutableItems = items.filter((item) =>
    MUTABLE_STATUSES.has(item.status),
  );
  const selectedTargets = Object.values(selectedMap);

  function updateUrl(mutator: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(searchParams.toString());
    mutator(next);
    setSelectedMap({});
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function toggleRow(item: ReviewIssueItem) {
    if (!MUTABLE_STATUSES.has(item.status)) return;
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[item.id]) delete next[item.id];
      else {
        next[item.id] = {
          id: item.id,
          expected_status: item.status as IssueBatchTarget['expected_status'],
        };
      }
      return next;
    });
  }

  function toggleAllMutable() {
    const allSelected =
      mutableItems.length > 0 &&
      mutableItems.every((item) => Boolean(selectedMap[item.id]));
    if (allSelected) {
      setSelectedMap({});
    } else {
      const next: Record<number, IssueBatchTarget> = {};
      for (const item of mutableItems) {
        next[item.id] = {
          id: item.id,
          expected_status: item.status as IssueBatchTarget['expected_status'],
        };
      }
      setSelectedMap(next);
    }
  }

  async function confirmBatchStatus() {
    if (!batchConfirmStatus || selectedTargets.length === 0) return;
    const status = batchConfirmStatus;
    setBatchConfirmStatus(null);
    setBanner(null);
    setErrorBanner(null);
    try {
      await batchUpdate.mutateAsync({
        status,
        targets: selectedTargets,
        ...(batchNote.trim() ? { note: batchNote.trim() } : {}),
      });
      setBanner(
        `已批量将 ${selectedTargets.length} 条问题更新为「${STATUS_LABEL[status]}」`,
      );
      setSelectedMap({});
      setBatchNote('');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '批量更新状态失败');
    }
  }

  async function handleSingleStatus(
    issueId: number,
    status: 'open' | 'fixed' | 'ignored' | 'false_positive',
  ) {
    setBanner(null);
    setErrorBanner(null);
    try {
      await updateIssue.mutateAsync({
        issueId,
        body: { status, note: noteDraft.trim() || null },
      });
      setNoteDraft('');
      setBanner(`问题 #${issueId} 已更新为「${STATUS_LABEL[status]}」`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '更新问题状态失败');
    }
  }

  function requestMerge() {
    if (!detailIssueId) return;
    const targetId = Number(mergeTargetId.trim());
    if (
      !Number.isInteger(targetId) ||
      targetId <= 0 ||
      targetId === detailIssueId
    ) {
      setErrorBanner('请输入有效的目标主问题 ID（不能与当前问题相同）');
      return;
    }
    setMergeConfirmTarget(targetId);
  }

  async function confirmMerge() {
    if (!detailIssueId || !mergeConfirmTarget) return;
    const targetId = mergeConfirmTarget;
    setMergeConfirmTarget(null);
    setBanner(null);
    setErrorBanner(null);
    try {
      await mergeIssue.mutateAsync({
        sourceIssueId: detailIssueId,
        targetId,
      });
      setMergeTargetId('');
      setBanner(`已将问题 #${detailIssueId} 合并到主问题 #${targetId}`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '合并重复问题失败');
    }
  }

  const detail = detailQuery.data;
  const occurrences = Array.isArray(detail?.occurrences)
    ? (detail.occurrences as Array<Record<string, unknown>>)
    : [];
  const events = Array.isArray(detail?.events)
    ? (detail.events as Array<Record<string, unknown>>)
    : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_TABS.map((tab) => {
            const count =
              tab.value === 'all' ? (counts.total ?? total) : counts[tab.value];
            return (
              <Button
                aria-pressed={filter.status === tab.value}
                key={tab.value}
                onClick={() =>
                  updateUrl((next) => {
                    next.set('status', tab.value);
                    next.delete('page');
                  })
                }
                size="sm"
                variant={filter.status === tab.value ? 'default' : 'outline'}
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

        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href="/findings">前往评审发现 →</Link>
          </Button>
          <Button
            disabled={listQuery.isFetching}
            onClick={() => void listQuery.refetch()}
            size="sm"
            variant="outline"
          >
            <RefreshCw
              className={`mr-1.5 size-3.5 ${listQuery.isFetching ? 'animate-spin' : ''}`}
            />
            刷新
          </Button>
        </div>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-5">
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              updateUrl((next) => {
                next.delete('page');
                if (keywordDraft.trim()) next.set('q', keywordDraft.trim());
                else next.delete('q');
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
              value={filter.repositoryId}
            >
              <option value="">全部项目</option>
              {repositories.map((repo) => (
                <option key={repo.id} value={String(repo.id)}>
                  {repo.name}
                </option>
              ))}
            </select>

            <select
              aria-label="严重级别筛选"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
              onChange={(e) =>
                updateUrl((next) => {
                  next.delete('page');
                  if (e.target.value !== 'all')
                    next.set('severity', e.target.value);
                  else next.delete('severity');
                })
              }
              value={filter.severity}
            >
              <option value="all">全部级别</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>

            <Input
              aria-label="搜索问题关键字"
              className="h-9 w-56 text-xs"
              onChange={(e) => setKeywordDraft(e.target.value)}
              placeholder="搜索标题、文件或描述…"
              value={keywordDraft}
            />
            <Button size="sm" type="submit" variant="secondary">
              查询
            </Button>
          </form>

          {banner ? (
            <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
              {banner}
            </div>
          ) : null}
          {errorBanner ? (
            <div
              className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
              role="alert"
            >
              {errorBanner}
            </div>
          ) : null}

          {session.canOperate && selectedTargets.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/30 bg-accent/5 px-3 py-2 text-xs">
              <span>
                已选择 <strong>{selectedTargets.length}</strong> 条问题
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  disabled={batchUpdate.isPending}
                  onClick={() => setBatchConfirmStatus('fixed')}
                  size="sm"
                >
                  批量标为已修复
                </Button>
                <Button
                  disabled={batchUpdate.isPending}
                  onClick={() => setBatchConfirmStatus('ignored')}
                  size="sm"
                  variant="outline"
                >
                  批量忽略
                </Button>
                <Button
                  disabled={batchUpdate.isPending}
                  onClick={() => setBatchConfirmStatus('false_positive')}
                  size="sm"
                  variant="destructive"
                >
                  批量标为误报
                </Button>
                <Button
                  onClick={() => setSelectedMap({})}
                  size="sm"
                  variant="ghost"
                >
                  取消
                </Button>
              </div>
            </div>
          ) : null}

          {listQuery.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : listQuery.isError ? (
            <div className="py-8 text-center text-sm text-danger" role="alert">
              无法加载待跟进问题列表。
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted">
              当前条件下暂无问题记录。
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    {session.canOperate ? (
                      <TableHead className="w-10">
                        <input
                          aria-label="全选当前页问题"
                          checked={
                            mutableItems.length > 0 &&
                            mutableItems.every((item) =>
                              Boolean(selectedMap[item.id]),
                            )
                          }
                          disabled={mutableItems.length === 0}
                          onChange={toggleAllMutable}
                          type="checkbox"
                        />
                      </TableHead>
                    ) : null}
                    <TableHead>ID</TableHead>
                    <TableHead>级别</TableHead>
                    <TableHead>项目 / 文件</TableHead>
                    <TableHead>问题摘要</TableHead>
                    <TableHead>提交人</TableHead>
                    <TableHead>出现次数</TableHead>
                    <TableHead>最近发现</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => {
                    const mutable = MUTABLE_STATUSES.has(item.status);
                    const sevKey = (item.severity ?? '').toLowerCase();
                    const sevMeta = SEVERITY_CN[sevKey];
                    return (
                      <TableRow
                        className="cursor-pointer hover:bg-secondary/25"
                        key={item.id}
                        onClick={() => openIssueDetail(item.id)}
                      >
                        {session.canOperate ? (
                          <TableCell onClick={(e) => e.stopPropagation()}>
                            <input
                              aria-label={`选择问题 #${item.id}`}
                              checked={Boolean(selectedMap[item.id])}
                              disabled={!mutable}
                              onChange={() => toggleRow(item)}
                              type="checkbox"
                            />
                          </TableCell>
                        ) : null}
                        <TableCell className="font-mono text-xs">
                          #{item.id}
                        </TableCell>
                        <TableCell>
                          <Badge variant={sevMeta?.variant ?? 'secondary'}>
                            {sevMeta?.label ?? item.severity ?? '未分级'}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="text-xs font-medium text-foreground">
                            {item.repository_name ?? '—'}
                          </div>
                          <code className="font-mono text-[11px] text-muted">
                            {item.path}
                          </code>
                        </TableCell>
                        <TableCell className="max-w-md truncate text-xs text-foreground">
                          {item.content ?? item.title ?? item.summary ?? '—'}
                        </TableCell>
                        <TableCell className="text-xs text-muted">
                          {item.last_author ?? '—'}
                        </TableCell>
                        <TableCell className="text-xs text-muted">
                          {item.occurrence_count ?? 1} 次
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted">
                          {item.updated_at
                            ? new Date(item.updated_at).toLocaleString('zh-CN')
                            : '—'}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              item.status === 'fixed'
                                ? 'success'
                                : item.status === 'open'
                                  ? 'warning'
                                  : 'secondary'
                            }
                          >
                            {STATUS_LABEL[item.status] ?? item.status}
                          </Badge>
                        </TableCell>
                        <TableCell
                          className="text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            onClick={() => openIssueDetail(item.id)}
                            size="sm"
                            variant="ghost"
                          >
                            详情
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted">
            <span>
              共 <strong className="text-foreground">{total}</strong> 条问题 ·
              第 {filter.page} / {totalPages} 页
            </span>
            <div className="flex items-center gap-2">
              <Button
                disabled={filter.page <= 1}
                onClick={() =>
                  updateUrl((next) => next.set('page', String(filter.page - 1)))
                }
                size="sm"
                variant="outline"
              >
                上一页
              </Button>
              <Button
                disabled={filter.page >= totalPages}
                onClick={() =>
                  updateUrl((next) => next.set('page', String(filter.page + 1)))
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

      {/* 问题结构化详情抽屉：发现描述 + 出现记录 + 时间线 + 重复问题合并 */}
      <Sheet
        onOpenChange={(open) => {
          if (!open) closeIssueDetail();
        }}
        open={detailIssueId !== null}
      >
        <SheetContent className="max-w-2xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>问题详情 #{detailIssueId ?? ''}</SheetTitle>
            <SheetDescription>
              查看缺陷聚合描述、各次评审命中记录、状态流转历史与重复合并操作。
            </SheetDescription>
          </SheetHeader>

          {detailQuery.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-32 w-full" />
            </div>
          ) : detail ? (
            <div className="space-y-4 text-xs">
              <div className="space-y-1.5 rounded-lg border border-border bg-secondary/20 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">
                    {STATUS_LABEL[String(detail.status ?? 'open')] ??
                      String(detail.status ?? 'open')}
                  </Badge>
                  {detail.severity ? (
                    <Badge variant="warning">{String(detail.severity)}</Badge>
                  ) : null}
                  <code className="font-mono text-[11px] text-muted">
                    {String(detail.path ?? '')}
                  </code>
                </div>
                <div className="text-sm font-medium text-foreground">
                  {String(detail.title ?? detail.summary ?? '无标题')}
                </div>
                {detail.description || detail.content ? (
                  <FindingDescription
                    content={String(detail.description ?? detail.content)}
                  />
                ) : null}
              </div>

              {session.canOperate && detail.status !== 'merged' ? (
                <div className="space-y-2 rounded-lg border border-border p-3">
                  <div className="font-medium text-foreground">处置流转</div>
                  <Input
                    aria-label="流转备注"
                    className="h-8 text-xs"
                    onChange={(e) => setNoteDraft(e.target.value)}
                    placeholder="填写处理备注（可选）"
                    value={noteDraft}
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['fixed', '标为已修复'],
                        ['ignored', '忽略'],
                        ['false_positive', '误报'],
                        ['open', '重新打开'],
                      ] as const
                    ).map(([st, label]) => (
                      <Button
                        disabled={updateIssue.isPending}
                        key={st}
                        onClick={() =>
                          detailIssueId &&
                          void handleSingleStatus(detailIssueId, st)
                        }
                        size="sm"
                        variant={st === 'fixed' ? 'default' : 'outline'}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}

              {session.canEdit && detail.status !== 'merged' ? (
                <div className="space-y-2 rounded-lg border border-border p-3">
                  <div className="flex items-center gap-1.5 font-medium text-foreground">
                    <GitMerge className="size-3.5" />
                    合并重复问题（管理员）
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="快速选择当前页主问题"
                      className="h-8 max-w-60 rounded-md border border-input bg-surface px-2 text-xs"
                      onChange={(e) => {
                        if (e.target.value) setMergeTargetId(e.target.value);
                      }}
                      value=""
                    >
                      <option value="">从本页候选主问题选择…</option>
                      {items
                        .filter((cand) => cand.id !== detailIssueId)
                        .map((cand) => (
                          <option key={cand.id} value={String(cand.id)}>
                            #{cand.id} ·{' '}
                            {(cand.content ?? cand.title ?? cand.path).slice(
                              0,
                              28,
                            )}
                          </option>
                        ))}
                    </select>
                    <Input
                      aria-label="目标主问题 ID"
                      className="h-8 w-36 text-xs"
                      onChange={(e) => setMergeTargetId(e.target.value)}
                      placeholder="输入主问题 ID，如 42"
                      value={mergeTargetId}
                    />
                    <Button
                      disabled={mergeIssue.isPending || !mergeTargetId.trim()}
                      onClick={requestMerge}
                      size="sm"
                      variant="outline"
                    >
                      {mergeIssue.isPending ? '合并中…' : '合并到目标问题'}
                    </Button>
                  </div>
                </div>
              ) : null}

              {occurrences.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="font-medium text-foreground">
                    命中记录（{occurrences.length}）
                  </div>
                  <div className="space-y-1.5">
                    {occurrences.map((occ) => {
                      const jid = Number(occ.job_id ?? 0);
                      const occKey = String(
                        occ.id ??
                          occ.finding_id ??
                          `${jid}-${String(occ.commit_sha ?? '')}-${String(occ.created_at ?? '')}`,
                      );
                      return (
                        <div
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
                          key={occKey}
                        >
                          <div>
                            {jid > 0 ? (
                              <Link
                                className="font-mono font-medium text-accent hover:underline"
                                href={`/jobs/${jid}`}
                              >
                                任务 #{jid}
                              </Link>
                            ) : (
                              <span>任务记录</span>
                            )}
                            {occ.commit_sha ? (
                              <code className="ml-2 font-mono text-[11px] text-muted">
                                {String(occ.commit_sha).slice(0, 8)}
                              </code>
                            ) : null}
                          </div>
                          <span className="text-muted">
                            {String(occ.created_at ?? '')}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {events.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="font-medium text-foreground">
                    流转时间线（{events.length}）
                  </div>
                  <div className="space-y-1.5">
                    {events.map((ev) => (
                      <div
                        className="rounded-lg border border-border px-3 py-2"
                        key={String(
                          ev.id ??
                            `${String(ev.new_status ?? ev.action ?? '')}-${String(ev.created_at ?? '')}`,
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-foreground">
                            {STATUS_LABEL[
                              String(
                                ev.new_status ?? ev.action ?? ev.status ?? '',
                              )
                            ] ??
                              String(
                                ev.new_status ??
                                  ev.action ??
                                  ev.status ??
                                  '更新',
                              )}
                          </span>
                          <span className="text-muted">
                            {String(ev.actor ?? '')}{' '}
                            {String(ev.created_at ?? '')}
                          </span>
                        </div>
                        {ev.note ? (
                          <p className="mt-1 text-muted">{String(ev.note)}</p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* 批量状态更新确认弹窗 */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setBatchConfirmStatus(null);
        }}
        open={Boolean(batchConfirmStatus)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              批量更新 {selectedTargets.length} 条问题为「
              {batchConfirmStatus ? STATUS_LABEL[batchConfirmStatus] : ''}」？
            </DialogTitle>
            <DialogDescription>
              可附带一条统一的处理备注记入每条问题的流转时间线。
            </DialogDescription>
          </DialogHeader>
          <Input
            aria-label="批量处理备注"
            onChange={(e) => setBatchNote(e.target.value)}
            placeholder="填写统一处理备注（可选）"
            value={batchNote}
          />
          <DialogFooter>
            <Button
              onClick={() => setBatchConfirmStatus(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={batchUpdate.isPending}
              onClick={() => void confirmBatchStatus()}
              type="button"
            >
              确认批量更新
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 重复问题合并确认弹窗 */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setMergeConfirmTarget(null);
        }}
        open={Boolean(mergeConfirmTarget)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              将问题 #{detailIssueId} 合并到主问题 #{mergeConfirmTarget}？
            </DialogTitle>
            <DialogDescription>
              合并后当前问题状态将变为「已合并」，所有命中记录归入主问题。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setMergeConfirmTarget(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={mergeIssue.isPending}
              onClick={() => void confirmMerge()}
              type="button"
            >
              确认合并
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
