'use client';

import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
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
import { parseProblemDetails } from '@/lib/api';
import { legacyHealthQuery, overviewSummaryQuery } from '../api/queries';

function statusBadgeVariant(status: string): BadgeProps['variant'] {
  const lower = status.toLowerCase();
  if (lower === 'succeeded' || lower === 'complete' || lower === 'completed') {
    return 'success';
  }
  if (lower === 'running' || lower === 'queued' || lower === 'pending') {
    return 'warning';
  }
  if (lower === 'failed' || lower === 'error' || lower === 'partial') {
    return 'destructive';
  }
  return 'secondary';
}

/** 运行概览主视图：聚合存量队列事实、Worker 健康度与最近 8 条评审任务。 */
export function OverviewDashboard() {
  const overview = useQuery(overviewSummaryQuery());
  const health = useQuery(legacyHealthQuery());

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant={health.data?.status === 'ok' ? 'success' : 'secondary'}
          >
            存量 API: {health.data?.status ?? '检测中'}
          </Badge>
          <Badge
            variant={
              health.data?.worker === 'running' ? 'success' : 'destructive'
            }
          >
            Python Worker: {health.data?.worker ?? '未知'}
          </Badge>
          {health.data?.auth_mode ? (
            <Badge variant="outline">鉴权: {health.data.auth_mode}</Badge>
          ) : null}
        </div>
        <Button
          disabled={overview.isFetching || health.isFetching}
          onClick={() => {
            void overview.refetch();
            void health.refetch();
          }}
          size="sm"
          variant="secondary"
        >
          <RefreshCw className="size-3.5" />
          <span>刷新</span>
        </Button>
      </div>

      {overview.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : overview.isError ? (
        <Card className="border-danger/40">
          <CardHeader>
            <CardTitle className="text-danger">加载运行概览失败</CardTitle>
            <CardDescription role="alert">
              {parseProblemDetails(overview.error).message}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              onClick={() => overview.refetch()}
              size="sm"
              variant="secondary"
            >
              重试
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between text-muted">
                  <span className="text-xs font-medium">活动队列</span>
                  <Activity className="size-4 text-accent" />
                </div>
                <CardTitle className="text-2xl">
                  {(overview.data.activity?.running ??
                    overview.data.summary.running) +
                    (overview.data.activity?.queued ??
                      overview.data.summary.queued)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted">
                执行中{' '}
                {overview.data.activity?.running ??
                  overview.data.summary.running}{' '}
                · 排队{' '}
                {overview.data.activity?.queued ?? overview.data.summary.queued}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between text-muted">
                  <span className="text-xs font-medium">已完成任务</span>
                  <CheckCircle2 className="size-4 text-success" />
                </div>
                <CardTitle className="text-2xl">
                  {overview.data.summary.complete}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted">
                累计 {overview.data.summary.total} · 已接入{' '}
                {overview.data.summary.repositories} 个仓库
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between text-muted">
                  <span className="text-xs font-medium">待关注异常</span>
                  <AlertTriangle className="size-4 text-warning" />
                </div>
                <CardTitle className="text-2xl">
                  {overview.data.summary.attention}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted">
                通知失败 {overview.data.summary.notification_failed} ·
                预合入异常{' '}
                {overview.data.todo.premerge_failed +
                  overview.data.todo.premerge_partial}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <span className="text-xs font-medium text-muted">
                  去重开放问题
                </span>
                <CardTitle className="text-2xl">
                  {overview.data.issue_todo?.open_count ?? '-'}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-1.5 text-xs">
                {overview.data.issue_todo?.severity_counts ? (
                  <>
                    <Badge variant="destructive">
                      严重 {overview.data.issue_todo.severity_counts.critical}
                    </Badge>
                    <Badge variant="warning">
                      高 {overview.data.issue_todo.severity_counts.high}
                    </Badge>
                  </>
                ) : (
                  <span className="text-muted">等待数据</span>
                )}
              </CardContent>
            </Card>
          </div>

          <Card className="p-0">
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <h2 className="text-sm font-semibold">最近评审任务</h2>
              <div className="flex items-center gap-3 text-xs">
                <Link className="text-accent hover:underline" href="/findings">
                  Findings 处置
                </Link>
                <Link className="text-accent hover:underline" href="/jobs">
                  全部任务
                </Link>
              </div>
            </div>
            {overview.data.recent.length === 0 ? (
              <p className="p-6 text-sm text-muted">暂无近期评审任务。</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ID</TableHead>
                    <TableHead>仓库</TableHead>
                    <TableHead>提交</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>门禁</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {overview.data.recent.map((job) => {
                    const displayStatus =
                      job.list_status ??
                      job.effective_status ??
                      job.status ??
                      'unknown';
                    const repoLabel =
                      job.repository_name ??
                      job.project_path ??
                      job.repo_name ??
                      `Job #${job.id}`;
                    return (
                      <TableRow key={job.id}>
                        <TableCell className="font-mono text-xs">
                          #{job.id}
                        </TableCell>
                        <TableCell className="font-medium">
                          {repoLabel}
                          {job.mr_iid ? (
                            <span className="ml-2 text-xs text-muted">
                              !{job.mr_iid}
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted">
                          {job.commit_sha ? job.commit_sha.slice(0, 10) : '-'}
                        </TableCell>
                        <TableCell>
                          <Badge variant={statusBadgeVariant(displayStatus)}>
                            {displayStatus}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {job.gate_decision ? (
                            <Badge variant="outline">{job.gate_decision}</Badge>
                          ) : (
                            <span className="text-xs text-muted">-</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
