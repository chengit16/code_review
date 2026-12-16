'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { parseProblemDetails } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { IssueStatusFilter } from '../api/keys';
import { useUpdateReviewIssue } from '../api/mutations';
import { reviewIssueDetailQuery, reviewIssuesListQuery } from '../api/queries';

function severityVariant(raw?: string | null): BadgeProps['variant'] {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'CRITICAL' || upper === 'HIGH') return 'destructive';
  if (upper === 'MEDIUM') return 'warning';
  if (upper === 'LOW') return 'secondary';
  return 'outline';
}

function ReviewIssueDetailSheet({
  issueId,
  onOpenChange,
}: {
  issueId: number | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [note, setNote] = useState('');
  const query = useQuery({
    ...reviewIssueDetailQuery(issueId ?? 0),
    enabled: issueId !== null,
  });
  const update = useUpdateReviewIssue();

  function changeStatus(
    status: 'open' | 'fixed' | 'ignored' | 'false_positive',
  ) {
    if (issueId === null) return;
    update.mutate(
      {
        issueId,
        body: { status, note: note.trim().length > 0 ? note.trim() : null },
      },
      { onSuccess: () => setNote('') },
    );
  }

  return (
    <Sheet onOpenChange={onOpenChange} open={issueId !== null}>
      <SheetContent className="max-w-2xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>
            待跟进问题 {issueId === null ? '' : `#${issueId}`}
          </SheetTitle>
          <SheetDescription>人工确认问题修复、误报或忽略状态</SheetDescription>
        </SheetHeader>

        {query.isPending ? (
          <Skeleton className="h-44 w-full" />
        ) : query.isError ? (
          <p className="text-sm text-danger" role="alert">
            {parseProblemDetails(query.error).message}
          </p>
        ) : (
          <div className="space-y-4">
            <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-bg p-3 font-mono text-xs text-foreground">
              {JSON.stringify(query.data, null, 2)}
            </pre>

            <Separator />

            <div className="space-y-3">
              <label
                className="block text-xs font-medium text-muted"
                htmlFor="issue-status-note"
              >
                状态变更说明（可选）
              </label>
              <Input
                id="issue-status-note"
                onChange={(event) => setNote(event.target.value)}
                placeholder="填写修复提交或误报原因"
                value={note}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={update.isPending}
                  onClick={() => changeStatus('fixed')}
                  size="sm"
                >
                  确认已修复
                </Button>
                <Button
                  disabled={update.isPending}
                  onClick={() => changeStatus('false_positive')}
                  size="sm"
                  variant="secondary"
                >
                  标记误报
                </Button>
                <Button
                  disabled={update.isPending}
                  onClick={() => changeStatus('ignored')}
                  size="sm"
                  variant="outline"
                >
                  忽略
                </Button>
                <Button
                  disabled={update.isPending}
                  onClick={() => changeStatus('open')}
                  size="sm"
                  variant="ghost"
                >
                  重新打开
                </Button>
              </div>
              {update.isError ? (
                <p className="text-xs text-danger" role="alert">
                  {parseProblemDetails(update.error).message}
                </p>
              ) : null}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** 跨任务去重待跟进问题表：支持状态 Tab、严重级别筛选、分页与人工状态处置。 */
export function ReviewIssuesTable() {
  const [status, setStatus] = useState<IssueStatusFilter>('open');
  const [severity, setSeverity] = useState('all');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const query = useQuery(reviewIssuesListQuery({ status, severity, page }));
  const totalPages =
    query.data === undefined
      ? 1
      : Math.max(1, Math.ceil(query.data.total / query.data.page_size));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          onValueChange={(value) => {
            setStatus(value as IssueStatusFilter);
            setPage(1);
          }}
          value={status}
        >
          <TabsList>
            <TabsTrigger value="open">待跟进</TabsTrigger>
            <TabsTrigger value="fixed">已修复</TabsTrigger>
            <TabsTrigger value="false_positive">误报</TabsTrigger>
            <TabsTrigger value="ignored">已忽略</TabsTrigger>
            <TabsTrigger value="all">全部</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="issues-severity">
            级别筛选
          </label>
          <select
            className={cn(
              'h-9 rounded-lg border border-border bg-bg px-3',
              'text-sm text-foreground outline-none focus:border-accent',
            )}
            id="issues-severity"
            onChange={(event) => {
              setSeverity(event.target.value);
              setPage(1);
            }}
            value={severity}
          >
            <option value="all">全部级别</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          <Button
            disabled={query.isFetching}
            onClick={() => query.refetch()}
            size="sm"
            variant="secondary"
          >
            <RefreshCw className="size-3.5" />
            <span>刷新</span>
          </Button>
        </div>
      </div>

      {query.isPending ? (
        <Skeleton className="h-52 w-full" />
      ) : query.isError ? (
        <Card className="border-danger/40">
          <CardHeader>
            <CardTitle className="text-danger">加载待跟进问题失败</CardTitle>
            <CardDescription role="alert">
              {parseProblemDetails(query.error).message}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              onClick={() => query.refetch()}
              size="sm"
              variant="secondary"
            >
              重试
            </Button>
          </CardContent>
        </Card>
      ) : query.data.items.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>暂无匹配问题</CardTitle>
          </CardHeader>
        </Card>
      ) : (
        <>
          <Card className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>级别</TableHead>
                  <TableHead>仓库 / 文件</TableHead>
                  <TableHead>问题描述</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {query.data.items.map((issue) => (
                  <TableRow key={issue.id}>
                    <TableCell>
                      <Badge variant={severityVariant(issue.severity)}>
                        {issue.severity ?? 'INFO'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="text-xs font-medium text-foreground">
                        {issue.repository_name ?? `#${issue.id}`}
                      </div>
                      <div className="font-mono text-xs text-muted">
                        {issue.path}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-md truncate text-xs text-foreground">
                      {issue.title ?? issue.summary ?? '-'}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{issue.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        onClick={() => setSelectedId(issue.id)}
                        size="sm"
                        variant="secondary"
                      >
                        详情 / 处置
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <div className="flex items-center justify-between text-xs text-muted">
            <span>
              共 {query.data.total} 条 · 第 {page} / {totalPages} 页
            </span>
            <div className="flex items-center gap-2">
              <Button
                disabled={page <= 1}
                onClick={() => setPage((c) => Math.max(1, c - 1))}
                size="sm"
                variant="secondary"
              >
                上一页
              </Button>
              <Button
                disabled={page >= totalPages}
                onClick={() => setPage((c) => Math.min(totalPages, c + 1))}
                size="sm"
                variant="secondary"
              >
                下一页
              </Button>
            </div>
          </div>
        </>
      )}

      <ReviewIssueDetailSheet
        issueId={selectedId}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
      />
    </div>
  );
}
