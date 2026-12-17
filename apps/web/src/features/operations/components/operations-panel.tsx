'use client';

import { useQuery } from '@tanstack/react-query';
import { Download, RefreshCw, Save, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { CopyButton } from '@/components/shared/copy-button';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { legacyDownloadFile } from '@/lib/legacy-api';
import {
  usePruneArtifactsMutation,
  usePruneOrphansMutation,
  useRetryAlertMutation,
  useSaveAlertConfigMutation,
  useSaveWorkerSchedulerMutation,
} from '../api/mutations';
import {
  maintenancePreviewQuery,
  operationsAlertsQuery,
  operationsNotificationTargetsQuery,
  operationsOverviewQuery,
  operationsPerformanceQuery,
  operationsServiceAddressesQuery,
  reconciliationReportQuery,
  workerSchedulerQuery,
} from '../api/queries';

type OperationsTab = 'runtime' | 'performance' | 'alerts' | 'maintenance';

const VALID_TABS = new Set<OperationsTab>([
  'runtime',
  'performance',
  'alerts',
  'maintenance',
]);

/** 运行监控 4 标签面板：运行与并发、性能分析、告警与通知、维护与诊断导出。 */
export function OperationsPanel() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();

  const rawTab = searchParams.get('tab') ?? 'runtime';
  const activeTab: OperationsTab = VALID_TABS.has(rawTab as OperationsTab)
    ? (rawTab as OperationsTab)
    : 'runtime';

  const [perfWindow, setPerfWindow] = useState<'24h' | '7d' | '30d'>('24h');
  const [concurrencyDraft, setConcurrencyDraft] = useState('2');
  const [schedulerVersion, setSchedulerVersion] = useState(0);
  const [alertEnabled, setAlertEnabled] = useState(false);
  const [alertQueueMin, setAlertQueueMin] = useState('15');
  const [alertTargetId, setAlertTargetId] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const overviewQuery = useQuery({
    ...operationsOverviewQuery(),
    refetchInterval: activeTab === 'runtime' ? 15_000 : false,
  });
  const schedulerQuery = useQuery(workerSchedulerQuery());
  const performanceQuery = useQuery({
    ...operationsPerformanceQuery(perfWindow),
    enabled: activeTab === 'performance',
  });
  const alertsQuery = useQuery(operationsAlertsQuery());
  const targetsQuery = useQuery({
    ...operationsNotificationTargetsQuery(),
    enabled: activeTab === 'alerts',
  });
  const previewQuery = useQuery({
    ...maintenancePreviewQuery(),
    enabled: activeTab === 'maintenance',
  });
  const reconciliationQuery = useQuery({
    ...reconciliationReportQuery(),
    enabled: activeTab === 'maintenance',
  });
  const addressesQuery = useQuery({
    ...operationsServiceAddressesQuery(),
    enabled: activeTab === 'maintenance',
  });

  const saveScheduler = useSaveWorkerSchedulerMutation();
  const saveAlertCfg = useSaveAlertConfigMutation();
  const retryAlert = useRetryAlertMutation();
  const pruneArtifacts = usePruneArtifactsMutation();
  const pruneOrphans = usePruneOrphansMutation();

  useEffect(() => {
    const cfg = schedulerQuery.data;
    if (!cfg) return;
    setConcurrencyDraft(
      String(cfg.model_task_concurrency ?? cfg.max_concurrency ?? 2),
    );
    setSchedulerVersion(Number(cfg.version ?? 0));
  }, [schedulerQuery.data]);

  useEffect(() => {
    const cfg = (alertsQuery.data?.config ??
      alertsQuery.data?.settings ??
      null) as Record<string, unknown> | null;
    if (!cfg) return;
    setAlertEnabled(Boolean(cfg.enabled));
    setAlertQueueMin(String(cfg.queue_minutes ?? 15));
    setAlertTargetId(cfg.target_id != null ? String(cfg.target_id) : '');
  }, [alertsQuery.data]);

  function handleTabChange(next: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', next);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }

  async function handleSaveScheduler(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    try {
      await saveScheduler.mutateAsync({
        model_task_concurrency: Math.max(1, Number(concurrencyDraft) || 1),
        version: schedulerVersion,
      });
      setNotice('Worker 模型并发度已更新');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `${err.message}（若提示版本冲突请刷新页面重试）`
          : '保存并发度失败',
      );
    }
  }

  async function handleSaveAlertConfig(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    try {
      await saveAlertCfg.mutateAsync({
        enabled: alertEnabled,
        queue_minutes: Math.max(1, Number(alertQueueMin) || 15),
        target_id: alertTargetId ? Number(alertTargetId) : null,
      });
      setNotice('飞书告警配置已保存');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存告警配置失败');
    }
  }

  async function handleExportDiagnostics() {
    setDownloading(true);
    setErrorMsg(null);
    try {
      await legacyDownloadFile(
        '/api/diagnostics/export',
        'open-code-review-diagnostics.json',
      );
      setNotice('已下载诊断包 open-code-review-diagnostics.json');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '导出诊断包失败');
    } finally {
      setDownloading(false);
    }
  }

  const overviewEntries = Object.entries(overviewQuery.data ?? {}).filter(
    ([, val]) =>
      typeof val === 'number' ||
      typeof val === 'string' ||
      typeof val === 'boolean',
  );
  const schedulerEntries = Object.entries(schedulerQuery.data ?? {}).filter(
    ([, val]) =>
      typeof val === 'number' ||
      typeof val === 'string' ||
      typeof val === 'boolean',
  );
  const workers = Array.isArray(overviewQuery.data?.workers)
    ? (overviewQuery.data.workers as Array<Record<string, unknown>>)
    : [];
  const deliveries = Array.isArray(alertsQuery.data?.deliveries)
    ? (alertsQuery.data.deliveries as Array<Record<string, unknown>>)
    : Array.isArray(alertsQuery.data?.items)
      ? (alertsQuery.data.items as Array<Record<string, unknown>>)
      : [];

  return (
    <div className="space-y-4">
      {notice ? (
        <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
          {notice}
        </div>
      ) : null}
      {errorMsg ? (
        <div
          className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {errorMsg}
        </div>
      ) : null}

      <Tabs onValueChange={handleTabChange} value={activeTab}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList className="flex-wrap">
            <TabsTrigger value="runtime">运行与并发</TabsTrigger>
            <TabsTrigger value="performance">性能分析</TabsTrigger>
            <TabsTrigger value="alerts">告警与通知</TabsTrigger>
            <TabsTrigger value="maintenance">维护与审计</TabsTrigger>
          </TabsList>
          <Button
            onClick={() => {
              void overviewQuery.refetch();
              void schedulerQuery.refetch();
              void alertsQuery.refetch();
            }}
            size="sm"
            variant="outline"
          >
            <RefreshCw className="mr-1.5 size-3.5" />
            刷新
          </Button>
        </div>

        {/* Tab 1: 运行与并发 */}
        <TabsContent className="space-y-4 pt-3" value="runtime">
          {overviewQuery.isPending ? (
            <Skeleton className="h-28 w-full" />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {overviewEntries.map(([key, val]) => (
                <Card key={key}>
                  <CardContent className="p-4">
                    <div className="text-xs text-muted">{key}</div>
                    <div className="mt-1 text-xl font-bold text-foreground">
                      {String(val)}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {workers.length > 0 ? (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">
                  Worker 心跳实例（{workers.length}）
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                {workers.map((w) => (
                  <div
                    className="flex items-center justify-between rounded-lg border border-border px-3 py-2"
                    key={String(w.worker_id ?? w.id ?? 'worker')}
                  >
                    <div>
                      <div className="font-mono font-medium">
                        {String(w.worker_id ?? w.id ?? 'worker')}
                      </div>
                      <div className="text-[11px] text-muted">
                        最近心跳：
                        {String(w.last_heartbeat ?? w.heartbeat_at ?? '—')}
                      </div>
                    </div>
                    <Badge
                      variant={w.status === 'online' ? 'success' : 'secondary'}
                    >
                      {String(w.status ?? 'active')}
                    </Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">调度器配置与并发控制</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {schedulerEntries.map(([key, val]) => (
                  <div
                    className="rounded-lg border border-border bg-secondary/15 px-3 py-2"
                    key={key}
                  >
                    <div className="text-[11px] text-muted">{key}</div>
                    <div className="font-mono font-semibold text-foreground">
                      {String(val)}
                    </div>
                  </div>
                ))}
              </div>

              {session.canEdit ? (
                <form
                  className="flex flex-wrap items-end gap-3 border-t border-border pt-3"
                  onSubmit={handleSaveScheduler}
                >
                  <div className="space-y-1">
                    <label
                      className="block font-medium"
                      htmlFor="worker-concurrency"
                    >
                      模型任务并发上限 (model_task_concurrency)
                    </label>
                    <Input
                      className="h-9 w-40 text-xs"
                      id="worker-concurrency"
                      max={32}
                      min={1}
                      onChange={(e) => setConcurrencyDraft(e.target.value)}
                      type="number"
                      value={concurrencyDraft}
                    />
                  </div>
                  <Button
                    disabled={saveScheduler.isPending}
                    size="sm"
                    type="submit"
                  >
                    <Save className="mr-1.5 size-3.5" />
                    {saveScheduler.isPending ? '保存中…' : '保存并发度'}
                  </Button>
                </form>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 2: 性能分析 */}
        <TabsContent className="space-y-4 pt-3" value="performance">
          <div className="flex items-center gap-2">
            {(['24h', '7d', '30d'] as const).map((w) => (
              <Button
                key={w}
                onClick={() => setPerfWindow(w)}
                size="sm"
                variant={perfWindow === w ? 'default' : 'outline'}
              >
                近 {w}
              </Button>
            ))}
          </div>

          {performanceQuery.isPending ? (
            <Skeleton className="h-40 w-full" />
          ) : performanceQuery.data ? (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">
                  性能与成本瓶颈快照（{perfWindow}）
                </CardTitle>
              </CardHeader>
              <CardContent>
                <pre className="max-h-96 overflow-auto rounded-lg bg-secondary/30 p-3 font-mono text-[11px]">
                  {JSON.stringify(performanceQuery.data, null, 2)}
                </pre>
              </CardContent>
            </Card>
          ) : (
            <p className="text-xs text-muted">当前时间窗暂无性能统计数据。</p>
          )}
        </TabsContent>

        {/* Tab 3: 告警与通知 */}
        <TabsContent className="space-y-4 pt-3" value="alerts">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">飞书队列积压告警配置</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                className="flex flex-wrap items-end gap-3 text-xs"
                onSubmit={handleSaveAlertConfig}
              >
                <label className="flex h-9 items-center gap-1.5">
                  <input
                    checked={alertEnabled}
                    disabled={!session.canEdit}
                    onChange={(e) => setAlertEnabled(e.target.checked)}
                    type="checkbox"
                  />
                  开启积压告警
                </label>
                <div className="space-y-1">
                  <label className="block text-muted" htmlFor="alert-queue-min">
                    排队阈值（分钟）
                  </label>
                  <Input
                    className="h-9 w-28 text-xs"
                    disabled={!session.canEdit}
                    id="alert-queue-min"
                    min={1}
                    onChange={(e) => setAlertQueueMin(e.target.value)}
                    type="number"
                    value={alertQueueMin}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-muted" htmlFor="alert-target">
                    接收飞书机器人
                  </label>
                  <select
                    className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
                    disabled={!session.canEdit}
                    id="alert-target"
                    onChange={(e) => setAlertTargetId(e.target.value)}
                    value={alertTargetId}
                  >
                    <option value="">不指定</option>
                    {(targetsQuery.data ?? []).map((t) => (
                      <option key={t.id} value={String(t.id)}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                {session.canEdit ? (
                  <Button
                    disabled={saveAlertCfg.isPending}
                    size="sm"
                    type="submit"
                  >
                    保存告警设置
                  </Button>
                ) : null}
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">
                告警投递记录（{deliveries.length}）
              </CardTitle>
            </CardHeader>
            <CardContent>
              {deliveries.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted">
                  暂无告警投递记录。
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>ID</TableHead>
                      <TableHead>告警内容</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {deliveries.map((d) => {
                      const id = Number(d.id ?? 0);
                      const status = String(d.status ?? 'unknown');
                      return (
                        <TableRow key={id}>
                          <TableCell className="font-mono text-xs">
                            #{id}
                          </TableCell>
                          <TableCell className="text-xs">
                            {String(d.summary ?? d.message ?? d.kind ?? '—')}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                status === 'sent'
                                  ? 'success'
                                  : status === 'failed'
                                    ? 'destructive'
                                    : 'secondary'
                              }
                            >
                              {status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            {session.canEdit && status === 'failed' ? (
                              <Button
                                disabled={retryAlert.isPending}
                                onClick={() => retryAlert.mutate(id)}
                                size="sm"
                                variant="outline"
                              >
                                重发
                              </Button>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 4: 维护与审计 */}
        <TabsContent className="space-y-4 pt-3 text-xs" value="maintenance">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">制品与孤儿记录清理</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {previewQuery.data ? (
                  <pre className="max-h-40 overflow-auto rounded-lg bg-secondary/30 p-2.5 font-mono text-[11px]">
                    {JSON.stringify(previewQuery.data, null, 2)}
                  </pre>
                ) : (
                  <p className="text-muted">加载清理预览中…</p>
                )}
                {session.canEdit ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      disabled={pruneArtifacts.isPending}
                      onClick={() => {
                        if (window.confirm('确认执行过期评审制品清理？')) {
                          pruneArtifacts.mutate();
                        }
                      }}
                      size="sm"
                      variant="outline"
                    >
                      <Trash2 className="mr-1 size-3.5" />
                      执行制品清理
                    </Button>
                    <Button
                      disabled={pruneOrphans.isPending}
                      onClick={() => {
                        if (window.confirm('确认清理孤儿任务与残留记录？')) {
                          pruneOrphans.mutate();
                        }
                      }}
                      size="sm"
                      variant="outline"
                    >
                      清理孤儿记录
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">
                  服务地址、对账与诊断包
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {addressesQuery.data ? (
                  <div className="space-y-1.5">
                    {Object.entries(addressesQuery.data)
                      .filter(([, v]) => typeof v === 'string' && v.length > 0)
                      .map(([k, v]) => (
                        <div
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-border px-2.5 py-1.5"
                          key={k}
                        >
                          <span className="text-muted">{k}</span>
                          <div className="flex items-center gap-1.5">
                            <code className="font-mono text-[11px]">
                              {String(v)}
                            </code>
                            <CopyButton label="复制" value={String(v)} />
                          </div>
                        </div>
                      ))}
                  </div>
                ) : null}

                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    disabled={downloading}
                    onClick={() => void handleExportDiagnostics()}
                    size="sm"
                  >
                    <Download className="mr-1.5 size-3.5" />
                    {downloading ? '导出中…' : '导出诊断包 (diagnostics.json)'}
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link href="/config-history">查看配置历史与回滚</Link>
                  </Button>
                </div>

                {reconciliationQuery.data ? (
                  <pre className="max-h-40 overflow-auto rounded-lg bg-secondary/30 p-2.5 font-mono text-[11px]">
                    {JSON.stringify(reconciliationQuery.data, null, 2)}
                  </pre>
                ) : null}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
