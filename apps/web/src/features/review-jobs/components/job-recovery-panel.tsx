'use client';

import { useQuery } from '@tanstack/react-query';
import { PlayCircle, RefreshCw, Settings2, StopCircle } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { createCommandId } from '@/lib/legacy-api';
import {
  useCancelJobRecovery,
  useCreateJobRecovery,
  useRetryRecoveryDelivery,
  useUpdateJobRecoveryBudget,
} from '../api/mutations';
import {
  reviewJobRecoveriesQuery,
  reviewJobRecoveryDeliveriesQuery,
  reviewJobRecoveryEligibilityQuery,
} from '../api/queries';

const ELIGIBILITY_REASONS: Record<string, string> = {
  active_recovery: '已有补审排队或执行中',
  nothing_remaining: '选中范围已无剩余失败文件',
  configuration_changed: '模型或规则快照已变化',
  configuration_unavailable: '无法读取当前模型配置',
  source_not_partial: '当前初审不满足补审条件',
  source_evidence_missing: '缺少可信初审结果或工件',
  source_evidence_invalid: '初审覆盖或快照证据校验未通过',
  source_expired: '源批次已超过领取期限',
  recovery_limit: '补审批次或累计预算已达上限',
};

export interface JobRecoveryPanelProps {
  jobId: number;
  sourceAttempt: number;
  canOperate: boolean;
  canEdit: boolean;
  coverage?: Record<string, unknown> | null;
  activeRecoveryId?: number | null;
  isPartial?: boolean;
}

interface CoverageReasonRow {
  path: string;
  classification: string;
  reason: string;
}

function normalizeCoverageEntries(raw: unknown): CoverageReasonRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    if (typeof item === 'string') {
      return { path: item, classification: '未提供', reason: '未提供' };
    }
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      return {
        path: String(rec.path ?? rec.item_id ?? rec.file ?? '未提供'),
        classification: String(
          rec.classification ?? rec.category ?? rec.kind ?? '未提供',
        ),
        reason: String(rec.reason ?? rec.message ?? rec.error ?? '未提供'),
      };
    }
    return { path: '未提供', classification: '未提供', reason: '未提供' };
  });
}

/** 失败文件补审与额度管理面板：支持覆盖失败/豁免原因展示、额度调整（乐观锁）、幂等发起补审与历史折叠。 */
export function JobRecoveryPanel({
  jobId,
  sourceAttempt,
  canOperate,
  canEdit,
  coverage = null,
  activeRecoveryId = null,
  isPartial = false,
}: JobRecoveryPanelProps) {
  const eligibilityQuery = useQuery(reviewJobRecoveryEligibilityQuery(jobId));
  const recoveriesQuery = useQuery(reviewJobRecoveriesQuery(jobId));
  const deliveriesQuery = useQuery(reviewJobRecoveryDeliveriesQuery(jobId));

  const createRecovery = useCreateJobRecovery();
  const updateBudget = useUpdateJobRecoveryBudget();
  const cancelRecovery = useCancelJobRecovery();
  const retryDelivery = useRetryRecoveryDelivery();

  const [triggerOpen, setTriggerOpen] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [timeoutSeconds, setTimeoutSeconds] = useState('300');
  const [tokenBudget, setTokenBudget] = useState('120000');
  const [maxBatches, setMaxBatches] = useState('3');
  const [maxTotalTokens, setMaxTotalTokens] = useState('300000');
  const [budgetReason, setBudgetReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const eligibility = eligibilityQuery.data;
  const recoveries = recoveriesQuery.data ?? [];
  const deliveries = deliveriesQuery.data ?? [];

  const eligible = Boolean(eligibility?.eligible);
  const failedFiles = Array.isArray(eligibility?.remaining_paths)
    ? (eligibility.remaining_paths as string[])
    : Array.isArray(eligibility?.failed_files)
      ? (eligibility.failed_files as string[])
      : [];
  const coverageFailed = normalizeCoverageEntries(coverage?.failed);
  const coverageWaived = normalizeCoverageEntries(coverage?.waived);
  const displayFailedRows: CoverageReasonRow[] =
    coverageFailed.length > 0
      ? coverageFailed
      : failedFiles.map((path) => ({
          path,
          classification: '未提供',
          reason: '未提供',
        }));
  const remainingCount = Number(
    eligibility?.remaining_count ?? displayFailedRows.length,
  );
  const budgetObj =
    eligibility?.budget && typeof eligibility.budget === 'object'
      ? (eligibility.budget as Record<string, unknown>)
      : null;
  const sourceRevision = Number(eligibility?.source_revision ?? 0);
  const budgetVersion = Number(
    budgetObj?.authorization_version ?? eligibility?.budget_version ?? 0,
  );
  const currentMaxBatches = Number(
    budgetObj?.max_batches ?? eligibility?.max_batches ?? 3,
  );
  const currentMaxTotalTokens = Number(
    budgetObj?.max_total_tokens ?? eligibility?.max_total_tokens ?? 300000,
  );
  const remainingBatches =
    typeof budgetObj?.remaining_batches === 'number'
      ? budgetObj.remaining_batches
      : Math.max(0, currentMaxBatches - recoveries.length);
  const reasonCode =
    typeof eligibility?.reason_code === 'string' ? eligibility.reason_code : '';
  const ineligibleReason =
    ELIGIBILITY_REASONS[reasonCode] ??
    (typeof eligibility?.reason === 'string'
      ? eligibility.reason
      : '当前不满足补审条件，请核对初审状态和诊断');

  async function handleCreateRecovery(event: React.FormEvent) {
    event.preventDefault();
    setActionError(null);
    setActionSuccess(null);
    try {
      await createRecovery.mutateAsync({
        jobId,
        body: {
          client_key: createCommandId(),
          source_attempt: sourceAttempt,
          source_revision: sourceRevision,
          timeout_seconds: Math.max(30, Number(timeoutSeconds) || 300),
          token_budget: Math.max(1000, Number(tokenBudget) || 120000),
        },
      });
      setTriggerOpen(false);
      setActionSuccess('已发起失败文件补审任务');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '发起补审失败');
    }
  }

  async function handleBudgetSave(event: React.FormEvent) {
    event.preventDefault();
    if (budgetReason.trim().length < 2) {
      setActionError('请填写额度调整原因（至少 2 个字符）');
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    try {
      await updateBudget.mutateAsync({
        jobId,
        body: {
          expected_version: budgetVersion,
          max_batches: Math.max(1, Number(maxBatches) || 3),
          max_total_tokens: Math.max(10000, Number(maxTotalTokens) || 300000),
          reason: budgetReason.trim(),
        },
      });
      setBudgetOpen(false);
      setBudgetReason('');
      setActionSuccess('补审额度已更新');
    } catch (err) {
      setActionError(
        err instanceof Error
          ? `${err.message}（若提示版本冲突请刷新后重试）`
          : '更新补审额度失败',
      );
    }
  }

  if (
    !eligibility &&
    recoveries.length === 0 &&
    deliveries.length === 0 &&
    displayFailedRows.length === 0 &&
    coverageWaived.length === 0
  ) {
    return null;
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <div className="flex items-center gap-2">
            <CardTitle>
              {isPartial || displayFailedRows.length > 0
                ? '补审资格'
                : '补审与历史'}
            </CardTitle>
            {eligible ? (
              <Badge variant="warning">可补审 {remainingCount} 个文件</Badge>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && budgetObj ? (
              <Button
                onClick={() => {
                  setActionError(null);
                  setMaxBatches(String(currentMaxBatches));
                  setMaxTotalTokens(String(currentMaxTotalTokens));
                  setBudgetOpen(true);
                }}
                size="sm"
                variant="outline"
              >
                <Settings2 className="mr-1.5 size-3.5" />
                调整补审额度
              </Button>
            ) : null}
            {canOperate && eligible ? (
              <Button
                onClick={() => {
                  setActionError(null);
                  setTriggerOpen(true);
                }}
                size="sm"
              >
                <PlayCircle className="mr-1.5 size-3.5" />
                继续审核剩余部分
              </Button>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="space-y-3 text-xs">
          {actionError ? (
            <p className="text-danger" role="alert">
              {actionError}
            </p>
          ) : null}
          {actionSuccess ? (
            <p className="text-success">{actionSuccess}</p>
          ) : null}

          {eligible ? (
            <p className="text-muted">
              剩余 {remainingCount} 个文件 · 还可补审 {remainingBatches}{' '}
              批。仅补审失败文件，不影响已有初审结果。
            </p>
          ) : eligibility ? (
            <div className="space-y-2 text-muted" role="status">
              <p className="font-semibold">当前无法补审：{ineligibleReason}</p>
              {[
                'source_evidence_missing',
                'source_evidence_invalid',
                'source_expired',
              ].includes(reasonCode) ? (
                <p>请先核对原始结果、工件保留情况和来源完整性。</p>
              ) : null}
              {reasonCode ? (
                <p>
                  资格原因码：<code>{reasonCode}</code>
                  。解除这一限制后仍会继续检查快照、范围、来源和预算。
                </p>
              ) : null}
            </div>
          ) : null}

          {displayFailedRows.length > 0 ? (
            <div className="space-y-1.5">
              <h4 className="text-sm font-semibold">
                失败文件（{displayFailedRows.length}）
              </h4>
              <Table className="table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[40%]">文件或项</TableHead>
                    <TableHead className="w-[22%]">分类</TableHead>
                    <TableHead className="w-[38%]">原因</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {displayFailedRows.map((row) => (
                    <TableRow
                      key={`${row.path}::${row.classification}::${row.reason}`}
                    >
                      <TableCell className="break-all font-mono text-xs">
                        {row.path}
                      </TableCell>
                      <TableCell>{row.classification}</TableCell>
                      <TableCell className="break-words text-muted">
                        {row.reason}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}

          {coverageWaived.length > 0 ? (
            <div className="space-y-1.5">
              <h4 className="text-sm font-semibold">
                豁免文件（{coverageWaived.length}）
              </h4>
              <Table className="table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[40%]">文件或项</TableHead>
                    <TableHead className="w-[22%]">分类</TableHead>
                    <TableHead className="w-[38%]">原因</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {coverageWaived.map((row) => (
                    <TableRow
                      key={`waived::${row.path}::${row.classification}::${row.reason}`}
                    >
                      <TableCell className="break-all font-mono text-xs">
                        {row.path}
                      </TableCell>
                      <TableCell>{row.classification}</TableCell>
                      <TableCell className="break-words text-muted">
                        {row.reason}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}

          {recoveries.length > 0 || deliveries.length > 0 || budgetObj ? (
            <details
              className="rounded-md border border-border bg-surface-subtle"
              open={Boolean(activeRecoveryId)}
            >
              <summary className="cursor-pointer px-3.5 py-2.5 text-xs font-medium text-foreground">
                补审额度、历史与补充通知（{recoveries.length} 批 /{' '}
                {deliveries.length} 通知）
              </summary>
              <div className="space-y-3 border-t border-border p-3">
                {recoveries.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="font-medium text-foreground">
                      补审执行记录
                    </div>
                    {recoveries.map((rec, idx) => {
                      const recId = Number(rec.id ?? idx);
                      const status = String(rec.status ?? 'unknown');
                      const active =
                        status === 'queued' || status === 'running';
                      return (
                        <div
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2"
                          key={recId}
                        >
                          <div>
                            <span className="font-medium text-foreground">
                              补审 #{recId}
                            </span>
                            <span className="ml-2 text-muted">
                              Token 预算：{String(rec.token_budget ?? '-')} ·
                              超时：{String(rec.timeout_seconds ?? '-')}s
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge
                              variant={
                                status === 'complete' || status === 'completed'
                                  ? 'success'
                                  : status === 'failed'
                                    ? 'destructive'
                                    : 'secondary'
                              }
                            >
                              {status}
                            </Badge>
                            {canOperate && active ? (
                              <Button
                                disabled={cancelRecovery.isPending}
                                onClick={() =>
                                  cancelRecovery.mutate({
                                    jobId,
                                    recoveryId: recId,
                                  })
                                }
                                size="sm"
                                variant="outline"
                              >
                                <StopCircle className="mr-1 size-3.5" />
                                取消
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {deliveries.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="font-medium text-foreground">
                      补审通知投递
                    </div>
                    {deliveries.map((del, idx) => {
                      const delId = Number(del.id ?? idx);
                      const status = String(del.status ?? 'unknown');
                      return (
                        <div
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2"
                          key={delId}
                        >
                          <div>
                            <span className="font-medium text-foreground">
                              通知 #{delId}
                            </span>
                            {del.error ? (
                              <span className="ml-2 text-danger">
                                {String(del.error)}
                              </span>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-2">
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
                            {canOperate && status === 'failed' ? (
                              <Button
                                disabled={retryDelivery.isPending}
                                onClick={() =>
                                  retryDelivery.mutate({
                                    jobId,
                                    deliveryId: delId,
                                  })
                                }
                                size="sm"
                                variant="outline"
                              >
                                <RefreshCw className="mr-1 size-3.5" />
                                重发
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </details>
          ) : null}
        </CardContent>
      </Card>

      <Dialog onOpenChange={setTriggerOpen} open={triggerOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>发起失败文件补审</DialogTitle>
            <DialogDescription>
              仅针对未覆盖的失败文件再次调用模型，系统会自动附带幂等键防止重复扣费。
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={handleCreateRecovery}>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  className="text-xs font-medium"
                  htmlFor="recovery-timeout"
                >
                  超时（秒）
                </label>
                <Input
                  id="recovery-timeout"
                  min={30}
                  onChange={(e) => setTimeoutSeconds(e.target.value)}
                  type="number"
                  value={timeoutSeconds}
                />
              </div>
              <div className="space-y-1">
                <label
                  className="text-xs font-medium"
                  htmlFor="recovery-tokens"
                >
                  Token 预算
                </label>
                <Input
                  id="recovery-tokens"
                  min={1000}
                  onChange={(e) => setTokenBudget(e.target.value)}
                  type="number"
                  value={tokenBudget}
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {[
                    { label: '60k', value: '60000' },
                    { label: '120k', value: '120000' },
                    { label: '240k', value: '240000' },
                  ].map((preset) => (
                    <Button
                      key={preset.value}
                      onClick={() => setTokenBudget(preset.value)}
                      size="sm"
                      type="button"
                      variant={
                        tokenBudget === preset.value ? 'default' : 'outline'
                      }
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button
                onClick={() => setTriggerOpen(false)}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={createRecovery.isPending} type="submit">
                {createRecovery.isPending ? '提交中…' : '确认发起补审'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog onOpenChange={setBudgetOpen} open={budgetOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>调整补审额度</DialogTitle>
            <DialogDescription>
              修改当前任务的最大补审批次和总 Token 上限（带乐观锁版本号校验）。
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={handleBudgetSave}>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="budget-batches">
                  最大批次数
                </label>
                <Input
                  id="budget-batches"
                  min={1}
                  onChange={(e) => setMaxBatches(e.target.value)}
                  type="number"
                  value={maxBatches}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="budget-tokens">
                  总 Token 上限
                </label>
                <Input
                  id="budget-tokens"
                  min={10000}
                  onChange={(e) => setMaxTotalTokens(e.target.value)}
                  type="number"
                  value={maxTotalTokens}
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium" htmlFor="budget-reason">
                调整原因
              </label>
              <Input
                id="budget-reason"
                onChange={(e) => setBudgetReason(e.target.value)}
                placeholder="说明扩大额度的必要性"
                required
                value={budgetReason}
              />
            </div>
            <DialogFooter>
              <Button
                onClick={() => setBudgetOpen(false)}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={updateBudget.isPending} type="submit">
                {updateBudget.isPending ? '保存中…' : '保存额度'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
