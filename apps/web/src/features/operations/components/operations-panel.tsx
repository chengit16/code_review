'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { parseProblemDetails } from '@/lib/api';
import { useRetryAlertDeliveryMutation } from '../api/mutations';
import {
  operationsAlertsQuery,
  operationsSummaryQuery,
  workerSchedulerConfigQuery,
} from '../api/queries';

interface AlertDeliveryRow {
  id: number;
  status?: string;
  event_type?: string;
  message?: string;
  created_at?: string;
}

function extractDeliveries(
  data: Record<string, unknown> | undefined,
): AlertDeliveryRow[] {
  if (data === undefined) return [];
  const raw = data.deliveries ?? data.items ?? data.recent_deliveries;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is AlertDeliveryRow =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as Record<string, unknown>).id === 'number',
  );
}

/** 运维监控面板：运行指标、告警投递重试与 Worker 调度器配置。 */
export function OperationsPanel() {
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const opsQuery = useQuery(operationsSummaryQuery());
  const alertsQuery = useQuery(operationsAlertsQuery());
  const schedulerQuery = useQuery(workerSchedulerConfigQuery());
  const retryDelivery = useRetryAlertDeliveryMutation();

  const deliveries = extractDeliveries(alertsQuery.data);

  return (
    <Tabs defaultValue="runtime">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabsList>
          <TabsTrigger value="runtime">运行状态</TabsTrigger>
          <TabsTrigger value="alerts">告警投递</TabsTrigger>
          <TabsTrigger value="scheduler">调度器配置</TabsTrigger>
        </TabsList>
        <Button
          onClick={() => {
            void opsQuery.refetch();
            void alertsQuery.refetch();
            void schedulerQuery.refetch();
          }}
          size="sm"
          variant="outline"
        >
          刷新全部
        </Button>
      </div>

      {notice ? (
        <p className="mt-3 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p
          className="mt-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {actionError}
        </p>
      ) : null}

      <TabsContent value="runtime">
        <Card>
          <CardHeader>
            <CardTitle>Worker 与队列运行状态</CardTitle>
          </CardHeader>
          <CardContent>
            {opsQuery.isPending ? (
              <Skeleton className="h-32 w-full" />
            ) : opsQuery.isError ? (
              <p className="text-sm text-danger" role="alert">
                {parseProblemDetails(opsQuery.error).message}
              </p>
            ) : (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {Object.entries(opsQuery.data)
                    .filter(
                      ([, val]) =>
                        typeof val === 'number' || typeof val === 'string',
                    )
                    .slice(0, 8)
                    .map(([key, val]) => (
                      <div
                        className="rounded-lg border border-border bg-bg p-3"
                        key={key}
                      >
                        <div className="text-xs text-muted">{key}</div>
                        <div className="mt-1 text-lg font-semibold">
                          {String(val)}
                        </div>
                      </div>
                    ))}
                </div>
                <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-bg p-3 text-xs">
                  {JSON.stringify(opsQuery.data, null, 2)}
                </pre>
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="alerts">
        <Card>
          <CardHeader>
            <CardTitle>告警投递记录（{deliveries.length}）</CardTitle>
          </CardHeader>
          <CardContent>
            {alertsQuery.isPending ? (
              <Skeleton className="h-32 w-full" />
            ) : alertsQuery.isError ? (
              <p className="text-sm text-danger" role="alert">
                {parseProblemDetails(alertsQuery.error).message}
              </p>
            ) : deliveries.length === 0 ? (
              <div className="space-y-3">
                <p className="text-sm text-muted">暂无异常告警投递记录。</p>
                <pre className="max-h-60 overflow-auto rounded-lg border border-border bg-bg p-3 text-xs">
                  {JSON.stringify(alertsQuery.data, null, 2)}
                </pre>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ID</TableHead>
                    <TableHead>类型</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>摘要</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deliveries.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-mono text-xs">
                        #{row.id}
                      </TableCell>
                      <TableCell>{row.event_type ?? '-'}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            row.status === 'failed'
                              ? 'destructive'
                              : row.status === 'sent'
                                ? 'success'
                                : 'secondary'
                          }
                        >
                          {row.status ?? '-'}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-md truncate text-xs text-muted">
                        {row.message ?? '-'}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          disabled={retryDelivery.isPending}
                          onClick={async () => {
                            setActionError(null);
                            setNotice(null);
                            try {
                              await retryDelivery.mutateAsync(row.id);
                              setNotice(`已重投告警 #${row.id}`);
                            } catch (err) {
                              setActionError(parseProblemDetails(err).message);
                            }
                          }}
                          size="sm"
                          variant="outline"
                        >
                          重试
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="scheduler">
        <Card>
          <CardHeader>
            <CardTitle>Worker 调度参数</CardTitle>
          </CardHeader>
          <CardContent>
            {schedulerQuery.isPending ? (
              <Skeleton className="h-24 w-full" />
            ) : schedulerQuery.isError ? (
              <p className="text-sm text-danger" role="alert">
                {parseProblemDetails(schedulerQuery.error).message}
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {Object.entries(schedulerQuery.data).map(([key, value]) => (
                  <div
                    className="rounded-lg border border-border bg-bg p-3"
                    key={key}
                  >
                    <div className="font-mono text-xs text-muted">{key}</div>
                    <div className="mt-1 text-xl font-semibold">{value}</div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  );
}
