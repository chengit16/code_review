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
import {
  useRetryAlertMutation,
  useSaveAlertConfigMutation,
} from '../api/mutations';
import {
  operationsAlertsQuery,
  operationsNotificationTargetsQuery,
} from '../api/queries';

const STATUS_LABELS: Record<string, string> = {
  sent: '已发送',
  failed: '发送失败',
  queued: '排队中',
  pending: '待发送',
};

function formatTime(value: unknown): string {
  if (typeof value !== 'string' || !value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString('zh-CN');
}

interface AlertDraft {
  enabled: boolean;
  target_id: number | null;
  queue_minutes: string;
}

/** 运行监控 Tab 3：主动飞书告警配置（含未保存草稿保护与必选通道校验）及分页告警投递表。 */
export function OperationsAlertsTab({
  canEdit,
  active,
  page,
  onPageChange,
}: {
  canEdit: boolean;
  active: boolean;
  page: number;
  onPageChange: (nextPage: number) => void;
}) {
  const alertsQuery = useQuery({
    ...operationsAlertsQuery(),
    enabled: active,
    refetchInterval: active ? 30_000 : false,
  });
  const targetsQuery = useQuery({
    ...operationsNotificationTargetsQuery(),
    enabled: active,
  });
  const saveAlertCfg = useSaveAlertConfigMutation();
  const retryAlert = useRetryAlertMutation();

  const [draft, setDraft] = useState<AlertDraft | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const serverCfg = (alertsQuery.data?.config ??
    alertsQuery.data?.settings ??
    null) as Record<string, unknown> | null;
  const serverDraft: AlertDraft = {
    enabled: Boolean(serverCfg?.enabled),
    target_id:
      typeof serverCfg?.target_id === 'number' ? serverCfg.target_id : null,
    queue_minutes: String(serverCfg?.queue_minutes ?? 15),
  };
  const current = draft ?? serverDraft;
  const dirty = draft !== null;

  const queueNum = Number(current.queue_minutes);
  const missingTarget = current.enabled && current.target_id === null;
  const validQueue =
    current.queue_minutes.trim() !== '' &&
    Number.isInteger(queueNum) &&
    queueNum >= 1 &&
    queueNum <= 1440;
  const targetsUnavailable = targetsQuery.isError || !targetsQuery.data;
  const canSubmit =
    canEdit && dirty && validQueue && !missingTarget && !targetsUnavailable;

  const deliveries = Array.isArray(alertsQuery.data?.deliveries)
    ? (alertsQuery.data.deliveries as Array<Record<string, unknown>>)
    : Array.isArray(alertsQuery.data?.items)
      ? (alertsQuery.data.items as Array<Record<string, unknown>>)
      : [];
  const pageSize = 10;
  const totalPages = Math.max(1, Math.ceil(deliveries.length / pageSize));
  const clampedPage = Math.min(Math.max(1, page), totalPages);
  const pageItems = deliveries.slice(
    (clampedPage - 1) * pageSize,
    clampedPage * pageSize,
  );

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSavedMsg(null);
    setErrorMsg(null);
    try {
      await saveAlertCfg.mutateAsync({
        enabled: current.enabled,
        target_id: current.target_id,
        queue_minutes: queueNum,
      });
      setDraft(null);
      setSavedMsg('告警设置已保存');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存告警配置失败');
    }
  }

  if (alertsQuery.isPending && !alertsQuery.data) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <CardTitle className="text-sm">主动告警设置</CardTitle>
          <Badge variant={serverDraft.enabled ? 'success' : 'secondary'}>
            {serverDraft.enabled ? '已开启' : '未开启'}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <form
            className="grid grid-cols-1 gap-3 sm:grid-cols-4 sm:items-end"
            onSubmit={handleSave}
          >
            <div className="space-y-1.5">
              <span className="block font-medium text-foreground">
                启用状态
              </span>
              <label className="flex h-9 items-center gap-2">
                <input
                  aria-label="主动飞书告警"
                  checked={current.enabled}
                  disabled={!canEdit || saveAlertCfg.isPending}
                  onChange={(e) => {
                    setDraft({ ...current, enabled: e.target.checked });
                    setSavedMsg(null);
                  }}
                  type="checkbox"
                />
                <span>主动飞书告警</span>
              </label>
            </div>

            <div className="space-y-1.5">
              <label
                className="block font-medium text-foreground"
                htmlFor="alert-target"
              >
                告警通道
              </label>
              <select
                className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
                disabled={
                  !canEdit || saveAlertCfg.isPending || targetsUnavailable
                }
                id="alert-target"
                onChange={(e) => {
                  const val = e.target.value;
                  setDraft({
                    ...current,
                    target_id: val === 'none' ? null : Number(val),
                  });
                  setSavedMsg(null);
                }}
                value={
                  current.target_id !== null
                    ? String(current.target_id)
                    : 'none'
                }
              >
                <option value="none">未选择</option>
                {(targetsQuery.data ?? []).map((t) => (
                  <option key={t.id} value={String(t.id)}>
                    {t.name}
                  </option>
                ))}
              </select>
              {missingTarget ? (
                <p className="text-[11px] text-danger" role="alert">
                  请先选择告警通道
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                className="block font-medium text-foreground"
                htmlFor="alert-threshold"
              >
                队列等待阈值（1～1440 分钟）
              </label>
              <Input
                className="h-9 text-xs"
                disabled={!canEdit || saveAlertCfg.isPending}
                id="alert-threshold"
                max={1440}
                min={1}
                onChange={(e) => {
                  setDraft({ ...current, queue_minutes: e.target.value });
                  setSavedMsg(null);
                }}
                step={1}
                type="number"
                value={current.queue_minutes}
              />
            </div>

            {canEdit ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  disabled={!canSubmit || saveAlertCfg.isPending}
                  size="sm"
                  type="submit"
                >
                  {saveAlertCfg.isPending ? '保存中…' : '保存告警设置'}
                </Button>
                {dirty ? (
                  <Button
                    disabled={saveAlertCfg.isPending}
                    onClick={() => {
                      setDraft(null);
                      setErrorMsg(null);
                    }}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    放弃更改
                  </Button>
                ) : null}
              </div>
            ) : null}
          </form>

          {savedMsg && !dirty ? (
            <p className="text-success" role="status">
              {savedMsg}
            </p>
          ) : null}
          {errorMsg ? (
            <p className="text-danger" role="alert">
              {errorMsg}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <CardTitle className="text-sm">告警与恢复通知</CardTitle>
          <span className="text-xs text-muted">
            {deliveries.length > 0
              ? `共 ${deliveries.length} 条 · 最近 100 条`
              : '最近 100 条'}
          </span>
        </CardHeader>
        <CardContent className="space-y-3">
          {deliveries.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted">暂无告警通知</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>消息</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>尝试</TableHead>
                    <TableHead>时间</TableHead>
                    <TableHead>诊断</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageItems.map((item) => {
                    const id = Number(item.id ?? 0);
                    const st = String(item.status ?? 'unknown');
                    const msg = String(
                      item.message ?? item.summary ?? item.kind ?? '—',
                    );
                    const errText =
                      typeof item.error === 'string' ? item.error : '';
                    return (
                      <TableRow key={id}>
                        <TableCell className="max-w-sm truncate text-xs text-foreground">
                          <span title={msg}>{msg}</span>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              st === 'sent'
                                ? 'success'
                                : st === 'failed'
                                  ? 'destructive'
                                  : 'secondary'
                            }
                          >
                            {STATUS_LABELS[st] ?? st}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted">
                          {Number(item.attempts ?? 1)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted">
                          {formatTime(item.created_at)}
                        </TableCell>
                        <TableCell className="max-w-xs truncate text-xs text-danger">
                          {errText || <span className="text-muted">—</span>}
                        </TableCell>
                        <TableCell className="text-right">
                          {canEdit && st === 'failed' ? (
                            <Button
                              aria-label={`重发告警 ${id}`}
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
            </div>
          )}

          {deliveries.length > pageSize ? (
            <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
              <span>
                第 {clampedPage} / {totalPages} 页
              </span>
              <div className="flex gap-2">
                <Button
                  disabled={clampedPage <= 1}
                  onClick={() => onPageChange(clampedPage - 1)}
                  size="sm"
                  variant="outline"
                >
                  上一页
                </Button>
                <Button
                  disabled={clampedPage >= totalPages}
                  onClick={() => onPageChange(clampedPage + 1)}
                  size="sm"
                  variant="outline"
                >
                  下一页
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
