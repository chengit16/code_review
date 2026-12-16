'use client';

import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { agentReviewMetricsQuery } from '../api/queries';

/** Mastra 评审运行与切流准入指标条。 */
export function ReviewMetricsBar() {
  const query = useQuery(agentReviewMetricsQuery());

  if (query.isPending) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (query.isError) return null;

  const m = query.data;
  const successPercent = `${Math.round(m.successRate * 100)}%`;

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Card>
        <CardHeader className="pb-1">
          <span className="text-xs font-medium text-muted">Mastra 总任务</span>
          <CardTitle className="text-2xl">{m.totalRuns}</CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted">
          Shadow {m.shadowRuns} · Primary {m.primaryRuns}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-1">
          <span className="text-xs font-medium text-muted">执行成功率</span>
          <CardTitle className="text-2xl">{successPercent}</CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted">
          成功 {m.succeededRuns} · 失败 {m.failedRuns} · 排队 {m.queuedRuns}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-1">
          <span className="text-xs font-medium text-muted">平均耗时</span>
          <CardTitle className="text-2xl">
            {m.avgDurationMs === null ? '-' : `${m.avgDurationMs} ms`}
          </CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted">
          Tokens: {m.totalPromptTokens + m.totalCompletionTokens}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-1">
          <span className="text-xs font-medium text-muted">累计 Findings</span>
          <CardTitle className="text-2xl">{m.totalFindings}</CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted">
          均值 {m.avgFindingsPerRun} 条 / 成功任务
        </CardContent>
      </Card>
    </div>
  );
}
