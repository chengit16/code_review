'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw, RotateCcw } from 'lucide-react';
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
import { useRetryReviewJob } from '../api/mutations';
import { reviewJobsListQuery } from '../api/queries';
import type { LegacyJobSummary } from '../schema';
import { ReviewJobDetailSheet } from './review-job-detail-sheet';

type JobTab = 'all' | 'active' | 'done' | 'attention';

function resolveStatus(job: LegacyJobSummary): string {
  return (
    job.list_status ??
    job.effective_status ??
    job.status ??
    'unknown'
  ).toLowerCase();
}

function matchesTab(job: LegacyJobSummary, tab: JobTab): boolean {
  if (tab === 'all') return true;
  const status = resolveStatus(job);
  if (tab === 'active') return status === 'queued' || status === 'running';
  if (tab === 'done') {
    return (
      status === 'succeeded' || status === 'complete' || status === 'completed'
    );
  }
  return status === 'failed' || status === 'partial' || status === 'error';
}

function statusBadgeVariant(status: string): BadgeProps['variant'] {
  if (
    status === 'succeeded' ||
    status === 'complete' ||
    status === 'completed'
  ) {
    return 'success';
  }
  if (status === 'running' || status === 'queued') return 'warning';
  if (status === 'failed' || status === 'partial' || status === 'error') {
    return 'destructive';
  }
  return 'secondary';
}

/** 存量评审任务列表：支持状态分组、关键字搜索、重审触发与详情抽屉。 */
export function ReviewJobsTable() {
  const [tab, setTab] = useState<JobTab>('all');
  const [keyword, setKeyword] = useState('');
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);

  const query = useQuery(reviewJobsListQuery());
  const retry = useRetryReviewJob();

  const normalizedKeyword = keyword.trim().toLowerCase();
  const filtered = (query.data ?? []).filter((job) => {
    if (!matchesTab(job, tab)) return false;
    if (normalizedKeyword.length === 0) return true;
    const haystack = [
      String(job.id),
      job.repository_name,
      job.project_path,
      job.repo_name,
      job.commit_sha,
      job.commit_author,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedKeyword);
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs onValueChange={(value) => setTab(value as JobTab)} value={tab}>
          <TabsList>
            <TabsTrigger value="all">全部</TabsTrigger>
            <TabsTrigger value="active">进行中</TabsTrigger>
            <TabsTrigger value="done">已完成</TabsTrigger>
            <TabsTrigger value="attention">异常 / 失败</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="jobs-search">
            搜索仓库或提交
          </label>
          <Input
            className="w-60"
            id="jobs-search"
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索仓库 / SHA / 作者"
            value={keyword}
          />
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

      {retry.isError ? (
        <p className="text-sm text-danger" role="alert">
          触发重审失败：{parseProblemDetails(retry.error).message}
        </p>
      ) : null}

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
      ) : filtered.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>暂无匹配的评审任务</CardTitle>
            <CardDescription>尝试切换状态分组或清空搜索条件。</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>ID</TableHead>
                <TableHead>仓库 / MR</TableHead>
                <TableHead>提交</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>门禁</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((job) => {
                const status = resolveStatus(job);
                const repo =
                  job.repository_name ??
                  job.project_path ??
                  job.repo_name ??
                  `Job #${job.id}`;
                return (
                  <TableRow key={job.id}>
                    <TableCell className="font-mono text-xs">
                      #{job.id}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium text-foreground">{repo}</div>
                      <div className="text-xs text-muted">
                        {job.mr_iid ? `MR !${job.mr_iid}` : '直接提交'}
                        {job.commit_author ? ` · ${job.commit_author}` : ''}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted">
                      {job.commit_sha ? job.commit_sha.slice(0, 10) : '-'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusBadgeVariant(status)}>
                        {status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {job.gate_decision ? (
                        <Badge variant="outline">{job.gate_decision}</Badge>
                      ) : (
                        <span className="text-xs text-muted">-</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center gap-2">
                        <Button
                          disabled={retry.isPending}
                          onClick={() => retry.mutate(job.id)}
                          size="sm"
                          variant="ghost"
                        >
                          <RotateCcw className="size-3.5" />
                          <span>重审</span>
                        </Button>
                        <Button
                          onClick={() => setSelectedJobId(job.id)}
                          size="sm"
                          variant="secondary"
                        >
                          详情
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}

      <ReviewJobDetailSheet
        jobId={selectedJobId}
        onOpenChange={(open) => {
          if (!open) setSelectedJobId(null);
        }}
      />
    </div>
  );
}
