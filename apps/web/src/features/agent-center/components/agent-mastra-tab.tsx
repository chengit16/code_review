'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRight, KeyRound, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
  agentMastraMetricsQuery,
  agentMastraReviewsQuery,
  agentMastraSchemesQuery,
} from '../api/queries';

/** Tab 4: Mastra v2 引擎统一融合视角（直连 NestJS v2 指标、异步队列与加密方案管理）。 */
export function AgentMastraTab() {
  const metricsQuery = useQuery(agentMastraMetricsQuery());
  const reviewsQuery = useQuery(agentMastraReviewsQuery());
  const schemesQuery = useQuery(agentMastraSchemesQuery());

  const metrics = metricsQuery.data;
  const reviews = reviewsQuery.data ?? [];
  const schemes = schemesQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-4 py-3 text-xs">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-accent" />
          <span className="font-medium text-foreground">
            Mastra v2 异步评审引擎（支持 AES-256-GCM 密钥入库与 Shadow/Primary
            渐进切流）
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm">
            <Link href="/agent-reviews">
              打开完整评审队列 <ArrowRight className="ml-1 size-3.5" />
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href="/agent-schemes">
              <KeyRound className="mr-1 size-3.5" />
              管理 Mastra 方案与密钥
            </Link>
          </Button>
        </div>
      </div>

      {metricsQuery.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : metrics ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Card>
            <CardContent className="p-3.5">
              <div className="text-[11px] text-muted">总评审次数</div>
              <div className="mt-1 text-xl font-bold text-foreground">
                {metrics.totalRuns}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3.5">
              <div className="text-[11px] text-muted">Shadow / Primary</div>
              <div className="mt-1 text-xl font-bold text-foreground">
                {metrics.shadowRuns} / {metrics.primaryRuns}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3.5">
              <div className="text-[11px] text-muted">成功率</div>
              <div className="mt-1 text-xl font-bold text-success">
                {(metrics.successRate * 100).toFixed(1)}%
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3.5">
              <div className="text-[11px] text-muted">累计发现数</div>
              <div className="mt-1 text-xl font-bold text-foreground">
                {metrics.totalFindings}
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">
              Mastra v2 评审方案（{schemes.length}）
            </CardTitle>
          </CardHeader>
          <CardContent>
            {schemes.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted">
                尚未配置 Mastra v2 方案。
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>方案</TableHead>
                    <TableHead>模型</TableHead>
                    <TableHead>密钥</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {schemes.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="font-medium text-foreground">
                        {s.name}
                        {s.isDefault ? (
                          <Badge className="ml-1.5" variant="success">
                            默认
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted">
                        {s.modelName}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted">
                        {s.apiKeyMask ?? s.apiKeyEnvVar ?? '未配置'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">
              近期 Mastra 异步评审（{reviews.length}）
            </CardTitle>
          </CardHeader>
          <CardContent>
            {reviews.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted">
                暂无 Mastra 评审运行记录。
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>项目 / MR</TableHead>
                    <TableHead>模式</TableHead>
                    <TableHead>状态</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reviews.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="text-xs font-medium text-foreground">
                        {r.repositoryPath} !{r.mrIid ?? '-'}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{r.mode}</Badge>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            r.status === 'SUCCEEDED'
                              ? 'success'
                              : r.status === 'FAILED'
                                ? 'destructive'
                                : 'secondary'
                          }
                        >
                          {r.status}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
