'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { parseProblemDetails } from '@/lib/api';
import {
  useCancelPremergeMutation,
  useRetryPremergeMutation,
} from '../api/mutations';
import { premergeDetailQuery, premergeListQuery } from '../api/queries';

function statusVariant(status: string | null | undefined) {
  switch (status) {
    case 'passed':
    case 'succeeded':
      return 'success' as const;
    case 'failed':
    case 'blocked':
      return 'destructive' as const;
    case 'running':
    case 'queued':
      return 'warning' as const;
    default:
      return 'secondary' as const;
  }
}

/** 预合入评审列表与详情抽屉。 */
export function PremergeBoard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [keyword, setKeyword] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const bookmarkRaw = searchParams.get('review') ?? searchParams.get('id');
  const bookmarkId =
    bookmarkRaw && /^\d+$/.test(bookmarkRaw) ? Number(bookmarkRaw) : null;

  const listQuery = useQuery(premergeListQuery());
  const bookmarkDetailQuery = useQuery({
    ...premergeDetailQuery(bookmarkId ?? 0),
    enabled: bookmarkId !== null,
  });

  useEffect(() => {
    if (!bookmarkId || !bookmarkDetailQuery.data) return;
    const record = bookmarkDetailQuery.data as Record<string, unknown>;
    const linkedJobId = Number(record.review_job_id ?? record.job_id ?? 0);
    if (linkedJobId > 0) {
      router.replace(`/jobs/${linkedJobId}`);
    } else {
      setSelectedId(bookmarkId);
    }
  }, [bookmarkDetailQuery.data, bookmarkId, router]);

  const detailQuery = useQuery({
    ...premergeDetailQuery(selectedId ?? 0),
    enabled: selectedId !== null,
  });
  const retryMutation = useRetryPremergeMutation();
  const cancelMutation = useCancelPremergeMutation();

  const normalized = keyword.trim().toLowerCase();
  const items = (listQuery.data ?? []).filter((item) => {
    if (normalized.length === 0) return true;
    const text = [
      item.repository_name ?? '',
      item.title ?? '',
      item.source_branch ?? '',
      item.status ?? '',
      String(item.id),
    ]
      .join(' ')
      .toLowerCase();
    return text.includes(normalized);
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          aria-label="搜索预合入评审"
          className="max-w-xs"
          onChange={(e) => setKeyword(e.target.value)}
          placeholder="按仓库、分支、标题或状态过滤"
          value={keyword}
        />
        <Button onClick={() => listQuery.refetch()} size="sm" variant="outline">
          刷新
        </Button>
      </div>

      {notice ? (
        <p className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p
          className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {actionError}
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>预合入 MR 评审记录（{items.length}）</CardTitle>
        </CardHeader>
        <CardContent>
          {listQuery.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : listQuery.isError ? (
            <p className="text-sm text-danger" role="alert">
              {parseProblemDetails(listQuery.error).message}
            </p>
          ) : items.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">
              暂无匹配的预合入评审记录。
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>ID</TableHead>
                  <TableHead>仓库 / MR</TableHead>
                  <TableHead>分支</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>门禁</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono text-xs">
                      #{item.id}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">
                        {item.repository_name ??
                          `仓库 #${item.repository_id ?? '-'}`}
                        {item.mr_iid ? ` !${item.mr_iid}` : ''}
                      </div>
                      {item.title ? (
                        <div className="text-xs text-muted">{item.title}</div>
                      ) : null}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted">
                      {item.source_branch ?? '-'} → {item.target_branch ?? '-'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(item.status)}>
                        {item.status ?? 'unknown'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {item.gate_decision ?? '-'}
                      </Badge>
                    </TableCell>
                    <TableCell className="space-x-1.5 text-right">
                      <Button
                        onClick={() => setSelectedId(item.id)}
                        size="sm"
                        variant="ghost"
                      >
                        详情
                      </Button>
                      <Button
                        disabled={retryMutation.isPending}
                        onClick={async () => {
                          setActionError(null);
                          setNotice(null);
                          try {
                            await retryMutation.mutateAsync(item.id);
                            setNotice(`已触发预合入 #${item.id} 重试`);
                          } catch (err) {
                            setActionError(parseProblemDetails(err).message);
                          }
                        }}
                        size="sm"
                        variant="outline"
                      >
                        重试
                      </Button>
                      {item.status === 'queued' || item.status === 'running' ? (
                        <Button
                          disabled={cancelMutation.isPending}
                          onClick={async () => {
                            setActionError(null);
                            setNotice(null);
                            try {
                              await cancelMutation.mutateAsync(item.id);
                              setNotice(`已取消预合入 #${item.id}`);
                            } catch (err) {
                              setActionError(parseProblemDetails(err).message);
                            }
                          }}
                          size="sm"
                          variant="ghost"
                        >
                          取消
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Sheet
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        open={selectedId !== null}
      >
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>预合入评审详情 #{selectedId}</SheetTitle>
            <SheetDescription>
              存量预合入评审原始快照与门禁明细
            </SheetDescription>
          </SheetHeader>
          {detailQuery.isPending ? (
            <Skeleton className="h-32 w-full" />
          ) : detailQuery.isError ? (
            <p className="text-sm text-danger" role="alert">
              {parseProblemDetails(detailQuery.error).message}
            </p>
          ) : detailQuery.data ? (
            <div className="space-y-3 pt-2 text-xs">
              {(
                [
                  ['任务编号', `#${String(detailQuery.data.id ?? selectedId)}`],
                  ['所属仓库', String(detailQuery.data.repository_name ?? '—')],
                  [
                    'MR 编号',
                    detailQuery.data.mr_iid
                      ? `!${String(detailQuery.data.mr_iid)}`
                      : '—',
                  ],
                  ['评审状态', String(detailQuery.data.status ?? '—')],
                  ['门禁状态', String(detailQuery.data.gate_status ?? '—')],
                  [
                    '源分支 → 目标分支',
                    `${String(detailQuery.data.source_branch ?? '—')} → ${String(detailQuery.data.target_branch ?? '—')}`,
                  ],
                  ['提交 SHA', String(detailQuery.data.head_sha ?? '—')],
                  ['创建时间', String(detailQuery.data.created_at ?? '—')],
                ] as const
              ).map(([label, val]) => (
                <div
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-secondary/15 px-3 py-2"
                  key={label}
                >
                  <span className="text-muted">{label}</span>
                  <span className="font-mono text-foreground">{val}</span>
                </div>
              ))}
              {detailQuery.data.error ? (
                <div
                  className="rounded-md border border-danger/30 bg-danger/10 p-3 text-danger"
                  role="alert"
                >
                  {String(detailQuery.data.error)}
                </div>
              ) : null}
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
