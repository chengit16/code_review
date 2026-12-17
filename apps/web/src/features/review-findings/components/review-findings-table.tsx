'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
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
import type { FeedbackTarget } from '@/lib/legacy-api-client';
import type { FindingsFilterKey } from '../api/keys';
import { useBatchFindingFeedback } from '../api/mutations';
import {
  reviewFindingsListQuery,
  reviewFindingsRepositoriesQuery,
} from '../api/queries';
import type { ReviewFindingItem } from '../schema';
import { ReviewFindingDetailSheet } from './review-finding-detail-sheet';

const SEVERITY_LABELS: Record<
  string,
  { label: string; variant: 'destructive' | 'warning' | 'secondary' }
> = {
  critical: { label: 'Critical', variant: 'destructive' },
  high: { label: 'High', variant: 'destructive' },
  medium: { label: 'Medium', variant: 'warning' },
  low: { label: 'Low', variant: 'secondary' },
};

const VERDICT_LABELS: Record<string, string> = {
  helpful: '有效',
  false_positive: '误报',
  ignored: '忽略',
  fixed: '已修复',
};

function parseFilter(params: URLSearchParams): FindingsFilterKey {
  const handlingRaw = params.get('handling') ?? 'pending';
  const handling: FindingsFilterKey['handling'] =
    handlingRaw === 'all' || handlingRaw === 'handled'
      ? handlingRaw
      : 'pending';
  const feedbackRaw = params.get('feedback') ?? 'all';
  const feedback: FindingsFilterKey['feedback'] = [
    'all',
    'helpful',
    'false_positive',
    'ignored',
    'fixed',
    'unmarked',
  ].includes(feedbackRaw)
    ? (feedbackRaw as FindingsFilterKey['feedback'])
    : 'all';

  return {
    handling,
    feedback,
    severity: params.get('severity') ?? 'all',
    repositoryId: params.get('repository_id') ?? '',
    commitAuthor: params.get('commit_author') ?? params.get('author') ?? '',
    since: params.get('since') ?? undefined,
    until: params.get('until') ?? undefined,
    category: params.get('category') ?? undefined,
    issueId: params.get('issue_id') ?? undefined,
    q: params.get('q') ?? '',
    page: Math.max(1, Number(params.get('page')) || 1),
    pageSize: Math.min(
      100,
      Math.max(10, Number(params.get('page_size')) || 20),
    ),
  };
}

/** 评审发现批量处置工作台：支持 URL 同步、仓库/提交人/反馈筛选、多选冻结批量反馈与详情抽屉。 */
export function ReviewFindingsTable() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();

  const filter = useMemo(() => parseFilter(searchParams), [searchParams]);
  const [keywordDraft, setKeywordDraft] = useState(filter.q);
  const [selectedMap, setSelectedMap] = useState<
    Record<string, FeedbackTarget>
  >({});
  const [selectedFinding, setSelectedFinding] =
    useState<ReviewFindingItem | null>(null);
  const [batchDialog, setBatchDialog] = useState<
    'helpful' | 'false_positive' | 'ignored' | null
  >(null);
  const [batchReason, setBatchReason] = useState('');
  const [batchMessage, setBatchMessage] = useState<string | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);

  const selectedTargets = Object.values(selectedMap);
  const hasSelection = selectedTargets.length > 0;

  const listQuery = useQuery(
    reviewFindingsListQuery(filter, { pausePolling: hasSelection }),
  );
  const repositoriesQuery = useQuery(reviewFindingsRepositoriesQuery());
  const batchMutation = useBatchFindingFeedback();

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / filter.pageSize));
  const repositories = repositoriesQuery.data ?? [];

  function updateUrl(mutator: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(searchParams.toString());
    mutator(next);
    setSelectedMap({});
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function toTarget(item: ReviewFindingItem): FeedbackTarget {
    return {
      finding_id: item.finding_id,
      job_id: item.job_id,
      source_attempt: item.source_attempt ?? 1,
      revision: item.revision ?? 0,
    };
  }

  function toggleRow(item: ReviewFindingItem) {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[item.finding_id]) delete next[item.finding_id];
      else next[item.finding_id] = toTarget(item);
      return next;
    });
  }

  function toggleAllCurrentPage() {
    const allSelected =
      items.length > 0 &&
      items.every((item) => Boolean(selectedMap[item.finding_id]));
    if (allSelected) {
      setSelectedMap({});
    } else {
      const next: Record<string, FeedbackTarget> = {};
      for (const item of items) {
        next[item.finding_id] = toTarget(item);
      }
      setSelectedMap(next);
    }
  }

  async function submitBatchFeedback() {
    if (!batchDialog || selectedTargets.length === 0) return;
    const trimmed = batchReason.trim();
    if (batchDialog === 'false_positive' && trimmed.length < 2) {
      setBatchError('批量标记误报必须填写至少 2 个字符的原因');
      return;
    }
    setBatchError(null);
    setBatchMessage(null);
    try {
      const res = await batchMutation.mutateAsync({
        verdict: batchDialog,
        targets: selectedTargets,
        ...(trimmed.length > 0 ? { reason: trimmed } : {}),
      });
      const failedIds = new Set<string>();
      const results = Array.isArray(res.results)
        ? (res.results as Array<Record<string, unknown>>)
        : [];
      for (const row of results) {
        const isConflict =
          typeof row.status === 'string'
            ? row.status !== 'updated'
            : row.ok === false;
        if (isConflict && typeof row.finding_id === 'string') {
          failedIds.add(row.finding_id);
        }
      }
      if (failedIds.size > 0) {
        setSelectedMap((prev) => {
          const retained: Record<string, FeedbackTarget> = {};
          for (const id of failedIds) {
            if (prev[id]) retained[id] = prev[id];
          }
          return retained;
        });
        setBatchMessage(
          `批量反馈已处理：成功 ${selectedTargets.length - failedIds.size} 条，失败/冲突 ${failedIds.size} 条（已保留勾选）`,
        );
      } else {
        setSelectedMap({});
        setBatchMessage(
          `已批量标记 ${selectedTargets.length} 条发现为「${VERDICT_LABELS[batchDialog]}」`,
        );
      }
      setBatchDialog(null);
      setBatchReason('');
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : '批量反馈提交失败');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['pending', '待处理'],
              ['handled', '已处理'],
              ['all', '全部发现'],
            ] as const
          ).map(([val, label]) => (
            <Button
              aria-pressed={filter.handling === val}
              key={val}
              onClick={() =>
                updateUrl((next) => {
                  next.set('handling', val);
                  next.delete('page');
                })
              }
              size="sm"
              variant={filter.handling === val ? 'default' : 'outline'}
            >
              {label}
            </Button>
          ))}
        </div>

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

            <CommitAuthorSelect
              onChange={(val) =>
                updateUrl((next) => {
                  next.delete('page');
                  if (val) next.set('commit_author', val);
                  else next.delete('commit_author');
                })
              }
              repositoryId={filter.repositoryId}
              scope="findings"
              value={filter.commitAuthor}
            />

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

            <select
              aria-label="反馈类型筛选"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
              onChange={(e) =>
                updateUrl((next) => {
                  next.delete('page');
                  if (e.target.value !== 'all')
                    next.set('feedback', e.target.value);
                  else next.delete('feedback');
                })
              }
              value={filter.feedback}
            >
              <option value="all">全部反馈</option>
              <option value="unmarked">未标记</option>
              <option value="helpful">有效</option>
              <option value="false_positive">误报</option>
              <option value="ignored">忽略</option>
              <option value="fixed">已修复</option>
            </select>

            <Input
              aria-label="搜索发现关键字"
              className="h-9 w-52 text-xs"
              onChange={(e) => setKeywordDraft(e.target.value)}
              placeholder="搜索文件路径、描述…"
              value={keywordDraft}
            />

            <Button size="sm" type="submit" variant="secondary">
              搜索
            </Button>
          </form>

          {batchMessage ? (
            <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
              {batchMessage}
            </div>
          ) : null}
          {batchError ? (
            <div
              className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
              role="alert"
            >
              {batchError}
            </div>
          ) : null}

          {session.canFeedback && hasSelection ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/30 bg-accent/5 px-3 py-2 text-xs">
              <span>
                已选择 <strong>{selectedTargets.length}</strong>{' '}
                条发现（轮询已暂停）
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  onClick={() => {
                    setBatchError(null);
                    setBatchDialog('helpful');
                  }}
                  size="sm"
                >
                  批量标为有效
                </Button>
                <Button
                  onClick={() => {
                    setBatchError(null);
                    setBatchDialog('false_positive');
                  }}
                  size="sm"
                  variant="destructive"
                >
                  批量标为误报
                </Button>
                <Button
                  onClick={() => {
                    setBatchError(null);
                    setBatchDialog('ignored');
                  }}
                  size="sm"
                  variant="outline"
                >
                  批量忽略
                </Button>
                <Button
                  onClick={() => setSelectedMap({})}
                  size="sm"
                  variant="ghost"
                >
                  取消勾选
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
              读取评审发现失败，请重试。
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted">
              当前条件下暂无评审发现。
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    {session.canFeedback ? (
                      <TableHead className="w-10">
                        <input
                          aria-label="全选当前页发现"
                          checked={
                            items.length > 0 &&
                            items.every((item) =>
                              Boolean(selectedMap[item.finding_id]),
                            )
                          }
                          onChange={toggleAllCurrentPage}
                          type="checkbox"
                        />
                      </TableHead>
                    ) : null}
                    <TableHead>级别</TableHead>
                    <TableHead>项目 / 文件位置</TableHead>
                    <TableHead>问题描述</TableHead>
                    <TableHead>提交人</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => {
                    const sev = (item.severity ?? 'medium').toLowerCase();
                    const sevMeta = SEVERITY_LABELS[sev] ?? {
                      label: sev,
                      variant: 'secondary' as const,
                    };
                    return (
                      <TableRow key={item.finding_id}>
                        {session.canFeedback ? (
                          <TableCell>
                            <input
                              aria-label={`选择发现 ${item.finding_id}`}
                              checked={Boolean(selectedMap[item.finding_id])}
                              onChange={() => toggleRow(item)}
                              type="checkbox"
                            />
                          </TableCell>
                        ) : null}
                        <TableCell>
                          <Badge variant={sevMeta.variant}>
                            {sevMeta.label}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="text-xs font-medium text-foreground">
                            {item.repository_name ?? '—'}{' '}
                            <Link
                              className="font-mono text-accent hover:underline"
                              href={`/jobs/${item.job_id}`}
                            >
                              #{item.job_id}
                            </Link>
                          </div>
                          <code className="font-mono text-[11px] text-muted">
                            {item.path}
                            {item.start_line ? `:${item.start_line}` : ''}
                          </code>
                        </TableCell>
                        <TableCell className="max-w-md truncate text-xs text-foreground">
                          {item.excerpt ?? item.summary ?? item.content ?? '—'}
                        </TableCell>
                        <TableCell className="text-xs text-muted">
                          {item.commit_author ?? '—'}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              item.feedback === 'false_positive'
                                ? 'warning'
                                : item.feedback === 'helpful'
                                  ? 'success'
                                  : 'secondary'
                            }
                          >
                            {item.feedback
                              ? (VERDICT_LABELS[item.feedback] ?? item.feedback)
                              : '待反馈'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            onClick={() => setSelectedFinding(item)}
                            size="sm"
                            variant="ghost"
                          >
                            查看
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
              共 <strong className="text-foreground">{total}</strong> 条发现 ·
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

      <ReviewFindingDetailSheet
        findingId={selectedFinding?.finding_id ?? null}
        onOpenChange={(open) => {
          if (!open) setSelectedFinding(null);
        }}
      />

      <Dialog
        onOpenChange={(open) => {
          if (!open) setBatchDialog(null);
        }}
        open={Boolean(batchDialog)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              批量标记为「{batchDialog ? VERDICT_LABELS[batchDialog] : ''}」
            </DialogTitle>
            <DialogDescription>
              将对已冻结的 {selectedTargets.length}{' '}
              条发现逐条提交反馈；发生版本冲突的记录会保留原值并在关闭后保持勾选。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label
              className="text-xs font-medium text-foreground"
              htmlFor="batch-finding-reason"
            >
              {batchDialog === 'false_positive'
                ? '误报原因（必填，至少 2 个字符）'
                : '备注说明（可选）'}
            </label>
            <textarea
              className="min-h-24 w-full rounded-lg border border-input bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
              id="batch-finding-reason"
              onChange={(e) => setBatchReason(e.target.value)}
              placeholder="填写处置理由或上下文…"
              value={batchReason}
            />
          </div>
          <DialogFooter>
            <Button
              onClick={() => setBatchDialog(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={
                batchMutation.isPending ||
                (batchDialog === 'false_positive' &&
                  batchReason.trim().length < 2)
              }
              onClick={() => void submitBatchFeedback()}
              type="button"
            >
              {batchMutation.isPending ? '提交中…' : '确认提交'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
