'use client';

import type { ReviewRunStatus } from '@ocr/shared';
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
import { useCancelAgentReview } from '../api/mutations';
import { agentReviewListQuery } from '../api/queries';
import { ReviewDetailSheet } from './review-detail-sheet';

const STATUS_BADGE: Record<ReviewRunStatus, BadgeProps['variant']> = {
  QUEUED: 'secondary',
  RUNNING: 'warning',
  SUCCEEDED: 'success',
  FAILED: 'destructive',
  CANCELLED: 'outline',
};

const FILTER_TABS: Array<{ value: 'ALL' | ReviewRunStatus; label: string }> = [
  { value: 'ALL', label: '全部' },
  { value: 'QUEUED', label: '排队中' },
  { value: 'RUNNING', label: '执行中' },
  { value: 'SUCCEEDED', label: '已完成' },
  { value: 'FAILED', label: '失败' },
];

/** Mastra 评审任务列表：支持状态筛选、取消排队任务与抽屉查看 Findings。 */
export function ReviewRunTable() {
  const [statusFilter, setStatusFilter] = useState<'ALL' | ReviewRunStatus>(
    'ALL',
  );
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const query = useQuery(
    agentReviewListQuery(statusFilter === 'ALL' ? undefined : statusFilter),
  );
  const cancel = useCancelAgentReview();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          onValueChange={(value) =>
            setStatusFilter(value as 'ALL' | ReviewRunStatus)
          }
          value={statusFilter}
        >
          <TabsList>
            {FILTER_TABS.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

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

      {query.isPending ? (
        <Card>
          <CardContent className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      ) : query.isError ? (
        <Card className="border-danger/40">
          <CardHeader>
            <CardTitle className="text-danger">加载评审任务失败</CardTitle>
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
            <CardTitle>暂无匹配的评审任务</CardTitle>
            <CardDescription>
              可通过下方表单入队一条影子评审任务，再启动 Worker 异步执行。
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>仓库 / MR</TableHead>
                <TableHead>提交</TableHead>
                <TableHead>模式</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>Findings</TableHead>
                <TableHead>耗时</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data.items.map((run) => (
                <TableRow key={run.id}>
                  <TableCell>
                    <div className="font-medium text-foreground">
                      {run.repositoryPath}
                    </div>
                    <div className="text-xs text-muted">
                      {run.mrIid === null ? '直接提交' : `MR !${run.mrIid}`}
                      {run.legacyJobId ? ` · 对照 ${run.legacyJobId}` : ''}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted">
                    {run.commitSha.slice(0, 10)}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{run.mode}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_BADGE[run.status]}>
                      {run.status}
                    </Badge>
                  </TableCell>
                  <TableCell>{run.findingCount}</TableCell>
                  <TableCell className="text-xs text-muted">
                    {run.durationMs === null ? '-' : `${run.durationMs} ms`}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-2">
                      {run.status === 'QUEUED' ? (
                        <Button
                          disabled={cancel.isPending}
                          onClick={() => cancel.mutate(run.id)}
                          size="sm"
                          variant="ghost"
                        >
                          取消
                        </Button>
                      ) : null}
                      <Button
                        onClick={() => setSelectedRunId(run.id)}
                        size="sm"
                        variant="secondary"
                      >
                        详情
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      <ReviewDetailSheet
        onOpenChange={(open) => {
          if (!open) setSelectedRunId(null);
        }}
        runId={selectedRunId}
      />
    </div>
  );
}
