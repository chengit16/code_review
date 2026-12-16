'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { parseProblemDetails } from '@/lib/api';
import {
  useFullReviewEventMutation,
  useRetryEventMutation,
} from '../api/mutations';
import { eventsListQuery } from '../api/queries';

/** GitLab Webhook 事件接收与重试中心。 */
export function EventsTable() {
  const [keyword, setKeyword] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const query = useQuery(eventsListQuery());
  const retryMutation = useRetryEventMutation();
  const fullReviewMutation = useFullReviewEventMutation();

  const normalized = keyword.trim().toLowerCase();
  const items = (query.data ?? []).filter((item) => {
    if (normalized.length === 0) return true;
    return [
      item.repository_name ?? '',
      item.event_type ?? '',
      item.status ?? '',
      item.commit_sha ?? '',
      String(item.id),
    ]
      .join(' ')
      .toLowerCase()
      .includes(normalized);
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          aria-label="搜索 Webhook 事件"
          className="max-w-xs"
          onChange={(e) => setKeyword(e.target.value)}
          placeholder="按仓库、事件类型、SHA 或状态过滤"
          value={keyword}
        />
        <Button onClick={() => query.refetch()} size="sm" variant="outline">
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
          <CardTitle>Webhook 接收事件（{items.length}）</CardTitle>
        </CardHeader>
        <CardContent>
          {query.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : query.isError ? (
            <p className="text-sm text-danger" role="alert">
              {parseProblemDetails(query.error).message}
            </p>
          ) : items.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">
              暂无匹配的 Webhook 事件。
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>ID</TableHead>
                  <TableHead>仓库</TableHead>
                  <TableHead>事件类型</TableHead>
                  <TableHead>提交</TableHead>
                  <TableHead>状态</TableHead>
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
                      </div>
                      {item.error_message ? (
                        <div className="text-xs text-danger">
                          {item.error_message}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {item.event_type ?? 'unknown'}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted">
                      {item.commit_sha ? item.commit_sha.slice(0, 10) : '-'}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.status === 'failed'
                            ? 'destructive'
                            : item.status === 'processed'
                              ? 'success'
                              : 'secondary'
                        }
                      >
                        {item.status ?? '-'}
                      </Badge>
                    </TableCell>
                    <TableCell className="space-x-1.5 text-right">
                      <Button
                        disabled={retryMutation.isPending}
                        onClick={async () => {
                          setActionError(null);
                          setNotice(null);
                          try {
                            await retryMutation.mutateAsync(item.id);
                            setNotice(`事件 #${item.id} 已重投`);
                          } catch (err) {
                            setActionError(parseProblemDetails(err).message);
                          }
                        }}
                        size="sm"
                        variant="outline"
                      >
                        重试
                      </Button>
                      <Button
                        disabled={fullReviewMutation.isPending}
                        onClick={async () => {
                          setActionError(null);
                          setNotice(null);
                          try {
                            await fullReviewMutation.mutateAsync(item.id);
                            setNotice(`事件 #${item.id} 已触发全量评审`);
                          } catch (err) {
                            setActionError(parseProblemDetails(err).message);
                          }
                        }}
                        size="sm"
                        variant="ghost"
                      >
                        全量评审
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
