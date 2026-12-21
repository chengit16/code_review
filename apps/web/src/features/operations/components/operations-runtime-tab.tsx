'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useSaveWorkerSchedulerMutation } from '../api/mutations';
import { workerSchedulerQuery } from '../api/queries';

const LANE_LABELS: Record<string, string> = {
  model: '模型评审',
  ingress: '事件与 Git 准备',
  delivery: '通知与行内发布',
};

const TASK_KIND_LABELS: Record<string, string> = {
  review: '合并后评审',
  review_recovery: '失败子集补审',
  recovery_notification: '补审补充通知',
  premerge: '合并前审查',
  model_check: '模型诊断',
  event: '事件展开',
  backfill: '补审扫描',
  git_check: 'Git/GitLab 诊断',
  rule_preview: '规则预览',
  notification: '飞书通知',
  publication: '行内发布',
  feishu_check: '飞书诊断',
};

const SLOT_STATES: Record<string, string> = {
  idle: '空闲',
  running: '执行中',
  stopped: '已停止',
  interrupted: '执行中断',
};

function formatTime(value: unknown): string {
  if (typeof value !== 'string' || !value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString('zh-CN');
}

function formatBackupAge(ageSeconds: unknown): string {
  if (typeof ageSeconds !== 'number' || !Number.isFinite(ageSeconds)) {
    return '时间未知';
  }
  if (ageSeconds < 3600)
    return `${Math.max(1, Math.round(ageSeconds / 60))} 分钟前`;
  if (ageSeconds < 48 * 3600) return `${Math.round(ageSeconds / 3600)} 小时前`;
  return `${Math.round(ageSeconds / 86400)} 天前`;
}

/** 运行监控 Tab 1：4 张语义 KPI 卡、运维风险告警条、Worker 心跳与执行槽、模型并发度设置。 */
export function OperationsRuntimeTab({
  data,
  isPending,
  canEdit,
  active,
}: {
  data: Record<string, unknown> | undefined;
  isPending: boolean;
  canEdit: boolean;
  active: boolean;
}) {
  const schedulerQuery = useQuery({
    ...workerSchedulerQuery(),
    enabled: active,
    refetchInterval: active ? 10_000 : false,
  });
  const saveScheduler = useSaveWorkerSchedulerMutation();

  const [draft, setDraft] = useState<{ value: string; version: number } | null>(
    null,
  );
  const [showHelp, setShowHelp] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  const jobsObj = (data?.jobs ?? null) as Record<string, unknown> | null;
  const execJobs = (data?.execution_jobs ?? null) as Record<
    string,
    unknown
  > | null;
  const deliveriesObj = (data?.deliveries ?? null) as Record<
    string,
    unknown
  > | null;
  const recoveryDeliveries = (data?.recovery_deliveries ?? null) as Record<
    string,
    unknown
  > | null;
  const backupObj = (data?.backup ?? null) as Record<string, unknown> | null;
  const scheduler = (data?.scheduler ?? null) as Record<string, unknown> | null;
  const alertsList = Array.isArray(data?.alerts)
    ? (data.alerts as string[])
    : [];

  const queuedCount =
    execJobs != null
      ? Number(execJobs.queued ?? 0)
      : data?.queued_jobs != null
        ? Number(data.queued_jobs)
        : null;
  const runningCount =
    execJobs != null
      ? Number(execJobs.running ?? 0)
      : data?.running_jobs != null
        ? Number(data.running_jobs)
        : null;
  const attentionCount =
    jobsObj != null
      ? Number(jobsObj.failed ?? 0) + Number(jobsObj.partial ?? 0)
      : null;

  const workerNodes = Array.isArray(scheduler?.worker_nodes)
    ? (scheduler.worker_nodes as Array<Record<string, unknown>>)
    : [];
  const slots = Array.isArray(scheduler?.slots)
    ? (scheduler.slots as Array<Record<string, unknown>>)
    : [];
  const aliveNodes = workerNodes.filter((n) => Boolean(n.alive)).length;
  const activeWorkers =
    typeof scheduler?.active_worker_count === 'number'
      ? scheduler.active_worker_count
      : workerNodes.length > 0
        ? aliveNodes
        : typeof data?.active_workers === 'number'
          ? data.active_workers
          : null;

  const runningModelTasks =
    scheduler?.running_model_tasks != null
      ? String(scheduler.running_model_tasks)
      : '未知';
  const appliedConcurrency =
    scheduler?.applied_concurrency ??
    scheduler?.model_task_concurrency ??
    schedulerQuery.data?.model_task_concurrency ??
    schedulerQuery.data?.max_concurrency;

  const failedDeliveries =
    Number(deliveriesObj?.failed ?? 0) +
    Number(recoveryDeliveries?.failed ?? 0);
  const sentDeliveries =
    Number(deliveriesObj?.sent ?? 0) + Number(recoveryDeliveries?.sent ?? 0);

  const diskFreeBytes =
    typeof data?.disk_free_bytes === 'number' ? data.disk_free_bytes : null;
  const diskFreeGb =
    diskFreeBytes !== null ? (diskFreeBytes / 1024 ** 3).toFixed(1) : null;
  const diskHealthy =
    diskFreeBytes !== null ? diskFreeBytes >= 2 * 1024 ** 3 : true;
  const backupAge =
    typeof backupObj?.age_seconds === 'number' ? backupObj.age_seconds : null;
  const backupHealthy = Boolean(
    backupObj?.healthy && backupAge !== null && backupAge <= 48 * 3600,
  );

  const infraRisks: string[] = [];
  if (diskFreeBytes !== null && !diskHealthy) {
    infraRisks.push('可用磁盘空间少于 2 GB');
  }
  if (backupObj && !backupHealthy) {
    infraRisks.push(
      '最近备份缺失、副本检查未通过或超过 48 小时；请到维护与审计核对',
    );
  }
  const extraAlerts = alertsList.filter(
    (item) =>
      !((attentionCount ?? 0) > 0 && item.includes('失败或部分完成')) &&
      !(!backupHealthy && item.startsWith('备份缺失、损坏或超过 48 小时')),
  );

  const serverConcurrency =
    schedulerQuery.data?.model_task_concurrency ??
    schedulerQuery.data?.max_concurrency;
  const serverVersion = Number(schedulerQuery.data?.version ?? 0);
  const inputVal =
    draft?.value ??
    (serverConcurrency != null ? String(serverConcurrency) : '');
  const numericVal = Number(inputVal);
  const validConcurrency =
    inputVal.trim() !== '' &&
    Number.isInteger(numericVal) &&
    numericVal >= 1 &&
    numericVal <= 10;

  async function handleSaveConcurrency(e: React.FormEvent) {
    e.preventDefault();
    if (!draft || !validConcurrency) return;
    setSavedMsg(null);
    setSaveErr(null);
    try {
      await saveScheduler.mutateAsync({
        model_task_concurrency: numericVal,
        version: draft.version,
      });
      setDraft(null);
      setSavedMsg('并发上限已保存，将在下一轮调度生效。');
    } catch (err) {
      setSaveErr(
        err instanceof Error
          ? `${err.message}（若提示版本冲突请放弃草稿并刷新）`
          : '保存并发上限失败',
      );
    }
  }

  if (isPending && !data) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 告警与基础设施风险提示条（置于 4 张 KPI 卡片上方，对齐 8781 r2） */}
      {data &&
      (failedDeliveries > 0 ||
        infraRisks.length > 0 ||
        extraAlerts.length > 0) ? (
        <div className="space-y-2 text-xs">
          {failedDeliveries > 0 ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#ffd591] bg-[#fff7e6] px-3.5 py-2.5 text-[#ad4e00]"
              role="status"
            >
              <span className="flex items-center gap-2 font-medium">
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-[#fa8c16]"
                />
                <span>通知失败 {failedDeliveries} 项</span>
              </span>
              <Link
                className="font-medium text-accent hover:underline"
                href="/jobs?view=notification_failed"
              >
                查看通知失败 ›
              </Link>
            </div>
          ) : null}

          {infraRisks.length > 0 ? (
            <div
              className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-warning-border bg-warning-soft px-3.5 py-2.5 text-foreground"
              role="alert"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="size-3.5 text-warning" />
                  <span>运维风险待核对</span>
                </div>
                {infraRisks.map((risk) => (
                  <div className="text-muted" key={risk}>
                    {risk}
                  </div>
                ))}
              </div>
              <Link
                className="shrink-0 font-medium text-accent hover:underline"
                href="/operations?tab=maintenance"
              >
                进入维护与审计
              </Link>
            </div>
          ) : null}

          {extraAlerts.length > 0 ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-border bg-warning-soft px-3.5 py-2.5 text-foreground"
              role="alert"
            >
              <div>
                <strong className="mr-1.5">
                  运行告警（{extraAlerts.length} 项）：
                </strong>
                {extraAlerts.join('；')}
              </div>
              <Link
                className="shrink-0 font-medium text-accent hover:underline"
                href="/operations?tab=alerts"
              >
                查看告警设置
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 4 张核心运行 KPI 卡片 */}
      <section
        aria-label="运行指标"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <Card className="rounded-xl border-card-border">
          <CardContent className="space-y-1 px-4 py-3">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>初审排队</span>
              {queuedCount !== null && queuedCount > 0 ? (
                <Link
                  className="text-accent hover:underline"
                  href="/jobs?view=active"
                >
                  查看 ›
                </Link>
              ) : null}
            </div>
            <div className="text-2xl font-bold text-foreground tabular-nums">
              {queuedCount ?? '未知'}
            </div>
            {data?.oldest_pending_at ? (
              <div className="text-[11px] text-muted">
                最早 {formatTime(data.oldest_pending_at)}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card className="rounded-xl border-card-border">
          <CardContent className="space-y-1 px-4 py-3">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>初审运行</span>
              {runningCount !== null && runningCount > 0 ? (
                <Link
                  className="text-accent hover:underline"
                  href="/jobs?view=active"
                >
                  查看 ›
                </Link>
              ) : null}
            </div>
            <div className="text-2xl font-bold text-foreground tabular-nums">
              {runningCount ?? '未知'}
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border-card-border">
          <CardContent className="space-y-1 px-4 py-3">
            <div className="text-xs text-muted">模型执行 / 并发上限</div>
            <div className="text-2xl font-bold text-foreground tabular-nums">
              {runningModelTasks} /{' '}
              {appliedConcurrency != null ? String(appliedConcurrency) : '未知'}
            </div>
            <div className="text-[11px] text-muted">
              {activeWorkers !== null
                ? `${activeWorkers} 个在线 Worker 共享`
                : '按调度配置控制'}
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border-card-border">
          <CardContent className="space-y-1 px-4 py-3">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>历史待关注评审</span>
              {(attentionCount ?? 0) > 0 ? (
                <Link
                  className="text-accent hover:underline"
                  href="/jobs?view=attention"
                >
                  查看任务 ›
                </Link>
              ) : null}
            </div>
            <div
              className={cn(
                'text-2xl font-bold tabular-nums',
                (attentionCount ?? 0) > 0
                  ? 'text-[#d46b08]'
                  : 'text-foreground',
              )}
            >
              {attentionCount ?? '未知'}
            </div>
            <div className="text-[11px] text-muted">
              {(attentionCount ?? 0) > 0
                ? '含部分完成 / 失败历史'
                : attentionCount === 0
                  ? '全部正常'
                  : '暂无统计'}
            </div>
          </CardContent>
        </Card>
      </section>

      {/* 主体两列：Worker 节点/执行槽 + 并发度设置 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
            <CardTitle className="text-sm">
              {workerNodes.length > 0
                ? 'Worker 节点与执行状态'
                : 'Worker 调度与执行槽'}
            </CardTitle>
            {workerNodes.length > 0 ? (
              <span className="text-xs text-muted">
                在线 {aliveNodes} / {workerNodes.length}
                {scheduler?.recovery_policy === 'multi_worker_lease_fence'
                  ? ' · 多 Worker 租约调度'
                  : ''}
              </span>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {scheduler &&
            (Boolean(scheduler.draining) ||
              (scheduler.applied_version != null &&
                scheduler.applied_version !== scheduler.config_version)) ? (
              <div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-warning">
                {scheduler.draining
                  ? '正在排空，等待在途任务自然结束'
                  : '新并发上限待 Worker 应用'}
              </div>
            ) : null}

            {workerNodes.length > 0 ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {workerNodes.map((node) => {
                  const alive = Boolean(node.alive);
                  const age = Math.max(
                    0,
                    Math.round(Number(node.heartbeat_age_seconds ?? 0)),
                  );
                  const activeLeases = Array.isArray(node.active_leases)
                    ? (node.active_leases as Array<Record<string, unknown>>)
                    : null;
                  const nodeStatusLabel = !alive
                    ? '心跳过期'
                    : activeLeases !== null
                      ? activeLeases.length > 0
                        ? '在线 · 执行中'
                        : '在线 · 空闲'
                      : '在线';
                  return (
                    <div
                      className="space-y-1.5 rounded-lg border border-border bg-secondary/15 p-3"
                      key={String(node.worker_id ?? 'worker')}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 font-mono font-medium text-foreground">
                          <span
                            className={`inline-block size-2 rounded-full ${alive ? 'bg-success' : 'bg-warning'}`}
                          />
                          {String(node.worker_id ?? 'worker')}
                        </span>
                        <Badge variant={alive ? 'success' : 'warning'}>
                          {nodeStatusLabel}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
                        <span>
                          主机{' '}
                          <code className="font-mono text-foreground">
                            {String(node.host_label ?? '—')}
                          </code>
                        </span>
                        <span>
                          PID{' '}
                          <code className="font-mono text-foreground">
                            {String(node.pid ?? '—')}
                          </code>
                        </span>
                        <span>心跳 {age} 秒前</span>
                      </div>
                      {activeLeases && activeLeases.length > 0 ? (
                        <div className="space-y-1 border-t border-border pt-1.5">
                          {activeLeases.map((lease) => {
                            const tid = Number(lease.task_id ?? 0);
                            const remaining = Number(
                              lease.remaining_seconds ?? 1,
                            );
                            const leaseKey = String(
                              lease.lease_id ??
                                lease.task_id ??
                                lease.started_at ??
                                'lease',
                            );
                            return (
                              <div
                                className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]"
                                key={leaseKey}
                              >
                                {tid > 0 ? (
                                  <Link
                                    className="text-accent hover:underline"
                                    href={`/jobs/${tid}#job-execution`}
                                  >
                                    评审任务 #{tid} · 查看阶段
                                  </Link>
                                ) : (
                                  <span className="text-muted">执行中任务</span>
                                )}
                                {remaining === 0 ? (
                                  <Badge variant="warning">租约待核对</Badge>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : slots.length > 0 ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {slots.map((slot) => {
                  const lane = String(slot.lane ?? 'model');
                  const slotIdx = Number(slot.slot_index ?? 1);
                  const state = String(slot.state ?? 'idle');
                  const stale =
                    !['stopped', 'interrupted'].includes(state) &&
                    Number(slot.heartbeat_age_seconds ?? 0) > 15;
                  return (
                    <div
                      className="space-y-1 rounded-lg border border-border bg-secondary/15 p-3"
                      key={String(slot.slot_id ?? `${lane}-${slotIdx}`)}
                    >
                      <div className="font-medium text-foreground">
                        {LANE_LABELS[lane] ?? lane}
                        {lane === 'model' ? ` #${slotIdx}` : ''}
                      </div>
                      <div className="text-muted">
                        {SLOT_STATES[state] ?? state}
                        {state === 'running'
                          ? ` · ${TASK_KIND_LABELS[String(slot.task_kind ?? '')] ?? '任务'} #${String(slot.task_id ?? '')}`
                          : ''}
                      </div>
                      <div className="text-[11px] text-muted">
                        心跳 {formatTime(slot.heartbeat_at)}
                      </div>
                      {stale ? (
                        <p className="text-[11px] text-warning">
                          心跳过期（在途任务不会被重复领取）
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="py-4 text-center text-muted">暂无执行槽心跳记录</p>
            )}

            {/* 基础设施摘要条 */}
            {data ? (
              <div className="grid grid-cols-1 gap-4 border-t border-border pt-3.5 sm:grid-cols-3">
                <div className="space-y-0.5">
                  <div className="text-[11px] text-muted">可用磁盘空间</div>
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    <span>
                      {diskFreeGb !== null ? `${diskFreeGb} GB` : '—'}
                    </span>
                    {diskFreeGb !== null ? (
                      <Badge variant={diskHealthy ? 'success' : 'warning'}>
                        {diskHealthy ? '充足' : '偏低'}
                      </Badge>
                    ) : null}
                  </div>
                </div>
                <div className="space-y-0.5">
                  <div className="text-[11px] text-muted">
                    PostgreSQL 最近备份
                  </div>
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    <span>{formatBackupAge(backupObj?.age_seconds)}</span>
                    {backupObj ? (
                      <Badge variant={backupHealthy ? 'success' : 'warning'}>
                        {backupHealthy ? '正常' : '待核对'}
                      </Badge>
                    ) : null}
                  </div>
                </div>
                <div className="space-y-0.5">
                  <div className="text-[11px] text-muted">飞书通知投递</div>
                  <div className="font-semibold text-foreground">
                    已发送 {sentDeliveries} · 失败 {failedDeliveries}
                  </div>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="text-sm">模型任务并发设置</CardTitle>
            {scheduler?.config_version != null || serverVersion > 0 ? (
              <span className="text-xs text-muted">
                版本 v{String(scheduler?.config_version ?? serverVersion)}
              </span>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {scheduler?.draining ? (
              <p className="rounded bg-warning/10 px-2.5 py-1.5 text-warning">
                正在排空，等待在途任务自然结束。
              </p>
            ) : null}
            {schedulerQuery.data &&
            scheduler?.applied_version != null &&
            serverVersion !== Number(scheduler.applied_version) ? (
              <p className="rounded bg-warning/10 px-2.5 py-1.5 text-warning">
                新并发上限等待 Worker 生效。
              </p>
            ) : null}

            <form className="space-y-2.5" onSubmit={handleSaveConcurrency}>
              <label
                className="block font-medium text-foreground"
                htmlFor="worker-capacity"
              >
                模型任务并发上限（1～10）
              </label>
              <div className="flex items-center gap-2">
                <Input
                  className="h-9 flex-1 text-xs"
                  disabled={!canEdit || saveScheduler.isPending}
                  id="worker-capacity"
                  max={10}
                  min={1}
                  onChange={(e) => {
                    setDraft({
                      value: e.target.value,
                      version: draft?.version ?? serverVersion,
                    });
                    setSavedMsg(null);
                    setSaveErr(null);
                  }}
                  step={1}
                  type="number"
                  value={inputVal}
                />
                {canEdit ? (
                  <Button
                    aria-label="保存并发上限"
                    disabled={
                      !draft || !validConcurrency || saveScheduler.isPending
                    }
                    size="sm"
                    type="submit"
                  >
                    保存上限
                  </Button>
                ) : null}
              </div>

              {draft ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-secondary/20 px-2.5 py-1.5 text-[11px] text-muted">
                  <span>
                    当前生效 {String(serverConcurrency ?? '—')} · 有未保存草稿
                  </span>
                  <Button
                    disabled={saveScheduler.isPending}
                    onClick={() => {
                      setDraft(null);
                      setSaveErr(null);
                      void schedulerQuery.refetch();
                    }}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    放弃草稿并刷新
                  </Button>
                </div>
              ) : null}
            </form>

            {savedMsg ? (
              <p className="text-success" role="status">
                {savedMsg}
              </p>
            ) : null}
            {saveErr ? (
              <p className="text-danger" role="alert">
                {saveErr}
              </p>
            ) : null}

            <p className="text-muted">
              同仓库任务串行，不同仓库可并行；调低上限会等待在途任务自然结束。
            </p>

            <div className="border-t border-border pt-2">
              <button
                className="flex w-full items-center gap-1.5 text-left font-normal text-muted hover:text-foreground"
                onClick={() => setShowHelp((v) => !v)}
                type="button"
              >
                <span>并发与费用说明</span>
                <ChevronDown
                  className={`size-3.5 transition-transform ${showHelp ? 'rotate-180' : ''}`}
                />
              </button>
              {showHelp ? (
                <p className="mt-1.5 text-muted">
                  调高上限可同时执行更多不同仓库的任务并增加模型调用费用；单任务内部文件并发由进程配置单独控制，建议逐步调高并观察限流与超时。
                </p>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
