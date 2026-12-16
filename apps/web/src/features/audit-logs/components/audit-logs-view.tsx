'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { parseProblemDetails } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { ConfigHistoryKind } from '../api/keys';
import {
  configHistoryQuery,
  legacyAuditLogsQuery,
  v2AuditEventsQuery,
} from '../api/queries';

/** 统一审计与配置历史面板：双栈展示 NestJS v2 审计记录、存量审计与脱敏配置差异。 */
export function AuditLogsView() {
  const [historyKind, setHistoryKind] =
    useState<ConfigHistoryKind>('repository');
  const v2Query = useQuery(v2AuditEventsQuery());
  const legacyQuery = useQuery(legacyAuditLogsQuery());
  const historyQuery = useQuery(configHistoryQuery(historyKind));

  return (
    <Tabs defaultValue="v2">
      <TabsList>
        <TabsTrigger value="v2">
          v2 控制面审计（{v2Query.data?.total ?? 0}）
        </TabsTrigger>
        <TabsTrigger value="legacy">
          存量审计日志（{legacyQuery.data?.total ?? 0}）
        </TabsTrigger>
        <TabsTrigger value="config-history">
          配置变更历史（{historyQuery.data?.total ?? 0}）
        </TabsTrigger>
      </TabsList>

      <TabsContent value="v2">
        {v2Query.isPending ? (
          <Skeleton className="h-44 w-full" />
        ) : v2Query.isError ? (
          <Card className="border-danger/40">
            <CardHeader>
              <CardTitle className="text-danger">加载 v2 审计失败</CardTitle>
              <CardDescription role="alert">
                {parseProblemDetails(v2Query.error).message}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                onClick={() => v2Query.refetch()}
                size="sm"
                variant="secondary"
              >
                重试
              </Button>
            </CardContent>
          </Card>
        ) : v2Query.data.items.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>暂无 v2 审计记录</CardTitle>
              <CardDescription>
                所有通过 apps/api 的写操作与鉴权拒绝事件将自动写入
                v2.audit_events。
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <Card className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>方法 / 路径</TableHead>
                  <TableHead>操作人</TableHead>
                  <TableHead>状态码</TableHead>
                  <TableHead>耗时</TableHead>
                  <TableHead>时间</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {v2Query.data.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono text-xs">
                      <Badge className="mr-2" variant="outline">
                        {item.method}
                      </Badge>
                      {item.path}
                    </TableCell>
                    <TableCell className="text-xs text-muted">
                      {item.actorId ?? 'anonymous'}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.statusCode >= 400 ? 'destructive' : 'success'
                        }
                      >
                        {item.statusCode}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted">
                      {item.durationMs} ms
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted">
                      {item.createdAt}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </TabsContent>

      <TabsContent value="legacy">
        {legacyQuery.isPending ? (
          <Skeleton className="h-44 w-full" />
        ) : legacyQuery.isError ? (
          <Card className="border-danger/40">
            <CardHeader>
              <CardTitle className="text-danger">加载存量审计失败</CardTitle>
              <CardDescription role="alert">
                {parseProblemDetails(legacyQuery.error).message}
              </CardDescription>
            </CardHeader>
          </Card>
        ) : legacyQuery.data.items.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>暂无存量审计日志</CardTitle>
            </CardHeader>
          </Card>
        ) : (
          <Card className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>动作 / 路径</TableHead>
                  <TableHead>操作人</TableHead>
                  <TableHead>目标</TableHead>
                  <TableHead>时间</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {legacyQuery.data.items.map((row, index) => (
                  <TableRow key={row.id ?? `legacy-${index}`}>
                    <TableCell className="font-mono text-xs">
                      {row.action ?? `${row.method ?? ''} ${row.path ?? ''}`}
                    </TableCell>
                    <TableCell className="text-xs text-muted">
                      {row.actor ?? '-'}
                    </TableCell>
                    <TableCell className="text-xs text-muted">
                      {row.target ?? '-'}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted">
                      {row.created_at ?? '-'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </TabsContent>

      <TabsContent className="space-y-3" value="config-history">
        <div className="flex items-center gap-2">
          <label
            className="text-xs font-medium text-muted"
            htmlFor="config-history-kind"
          >
            配置类型
          </label>
          <select
            className={cn(
              'h-9 rounded-lg border border-border bg-bg px-3',
              'text-sm text-foreground outline-none focus:border-accent',
            )}
            id="config-history-kind"
            onChange={(event) =>
              setHistoryKind(event.target.value as ConfigHistoryKind)
            }
            value={historyKind}
          >
            <option value="repository">仓库配置</option>
            <option value="model_profile">模型档案</option>
            <option value="notification_target">飞书通知目标</option>
          </select>
        </div>
        {historyQuery.isPending ? (
          <Skeleton className="h-44 w-full" />
        ) : historyQuery.isError ? (
          <Card className="border-danger/40">
            <CardHeader>
              <CardTitle className="text-danger">加载配置历史失败</CardTitle>
              <CardDescription role="alert">
                {parseProblemDetails(historyQuery.error).message}
              </CardDescription>
            </CardHeader>
          </Card>
        ) : historyQuery.data.items.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>暂无配置变更记录</CardTitle>
            </CardHeader>
          </Card>
        ) : (
          <div className="space-y-3">
            {historyQuery.data.items.map((rev) => (
              <Card key={rev.id}>
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">#{rev.id}</Badge>
                      <CardTitle className="text-sm">
                        {rev.kind ?? 'config'} · {rev.action}
                      </CardTitle>
                    </div>
                    <span className="font-mono text-xs text-muted">
                      {rev.actor} · {rev.created_at}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-1 text-xs">
                  {rev.changes.length === 0 ? (
                    <span className="text-muted">无字段级差异</span>
                  ) : (
                    rev.changes.map((change) => (
                      <div
                        className="font-mono text-muted"
                        key={`${rev.id}-${change.field}`}
                      >
                        {change.field}:{' '}
                        {change.secret
                          ? '[REDACTED]'
                          : `${JSON.stringify(change.before)} -> ${JSON.stringify(change.after)}`}
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </TabsContent>
    </Tabs>
  );
}
