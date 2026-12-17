'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Download, RefreshCw, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { CopyButton } from '@/components/shared/copy-button';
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
import { Skeleton } from '@/components/ui/skeleton';
import { legacyDownloadFile } from '@/lib/legacy-api';
import {
  usePruneArtifactsMutation,
  usePruneOrphansMutation,
} from '../api/mutations';
import {
  maintenancePreviewQuery,
  operationsDeploymentSummaryQuery,
  operationsServiceAddressesQuery,
  reconciliationReportQuery,
} from '../api/queries';

function formatTime(value: unknown): string {
  if (typeof value !== 'string' || !value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString('zh-CN');
}

/** 运行监控 Tab 4：存储备份、保留天数工件清理弹窗、服务入口、部署配置摘要与数据对账诊断包。 */
export function OperationsMaintenanceTab({
  data,
  canEdit,
  active,
}: {
  data: Record<string, unknown> | undefined;
  canEdit: boolean;
  active: boolean;
}) {
  const [daysInput, setDaysInput] = useState('90');
  const [confirmPruneOpen, setConfirmPruneOpen] = useState(false);
  const [confirmOrphanOpen, setConfirmOrphanOpen] = useState(false);
  const [showDeployNote, setShowDeployNote] = useState(false);
  const [showReconciliation, setShowReconciliation] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const daysNum = Number(daysInput);
  const validDays =
    daysInput.trim() !== '' &&
    Number.isInteger(daysNum) &&
    daysNum >= 7 &&
    daysNum <= 3650;

  const previewQuery = useQuery({
    ...maintenancePreviewQuery(validDays ? daysNum : 90),
    enabled: active && validDays,
  });
  const addressesQuery = useQuery({
    ...operationsServiceAddressesQuery(),
    enabled: active,
  });
  const deploymentQuery = useQuery({
    ...operationsDeploymentSummaryQuery(),
    enabled: active,
  });
  const reconciliationQuery = useQuery({
    ...reconciliationReportQuery(),
    enabled: active && showReconciliation,
  });

  const pruneArtifacts = usePruneArtifactsMutation();
  const pruneOrphans = usePruneOrphansMutation();

  const backupObj = (data?.backup ?? null) as Record<string, unknown> | null;
  const backupHealthy = Boolean(backupObj?.healthy);
  const backupAge =
    typeof backupObj?.age_seconds === 'number' ? backupObj.age_seconds : null;
  const diskFreeBytes =
    typeof data?.disk_free_bytes === 'number' ? data.disk_free_bytes : null;
  const orphanCount =
    typeof data?.orphan_artifacts === 'number' ? data.orphan_artifacts : null;

  const previewCount = Number(previewQuery.data?.count ?? 0);
  const previewBytes = Number(previewQuery.data?.bytes ?? 0);

  const deploy = deploymentQuery.data;
  const recon = reconciliationQuery.data;
  const reconChecked = (recon?.checked ?? {}) as Record<string, unknown>;
  const reconIssues = Array.isArray(recon?.issues)
    ? (recon.issues as Array<Record<string, unknown>>)
    : [];

  async function handleConfirmPrune() {
    if (!validDays) return;
    setConfirmPruneOpen(false);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await pruneArtifacts.mutateAsync(daysNum);
      setNotice(`已清理 ${Number(res.count ?? 0)} 个旧工件目录`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '清理旧工件失败');
    }
  }

  async function handleConfirmOrphan() {
    setConfirmOrphanOpen(false);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await pruneOrphans.mutateAsync();
      setNotice(`已清理 ${Number(res.count ?? 0)} 个已删除项目目录`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '清理遗留目录失败');
    }
  }

  async function handleDownloadDiagnostics() {
    setDownloading(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      await legacyDownloadFile(
        '/api/diagnostics/export',
        'open-code-review-diagnostics.json',
      );
      setNotice('脱敏诊断包已下载');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '下载脱敏诊断包失败');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="space-y-4 text-xs">
      {notice ? (
        <div
          className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-success"
          role="status"
        >
          {notice}
        </div>
      ) : null}
      {errorMsg ? (
        <div
          className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-danger"
          role="alert"
        >
          {errorMsg}
        </div>
      ) : null}

      {/* 第一行：存储与备份 + 工件清理 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="text-sm">存储与备份</CardTitle>
            {backupObj ? (
              <Badge variant={backupHealthy ? 'success' : 'warning'}>
                {backupHealthy ? '备份正常' : '待检查'}
              </Badge>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-3">
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-border px-3 py-2">
                <dt className="text-[11px] text-muted">可用空间</dt>
                <dd className="mt-0.5 font-semibold text-foreground">
                  {diskFreeBytes !== null
                    ? `${(diskFreeBytes / 1024 ** 3).toFixed(1)} GB`
                    : '—'}
                </dd>
              </div>
              <div className="rounded-lg border border-border px-3 py-2">
                <dt className="text-[11px] text-muted">最近成对备份</dt>
                <dd className="mt-0.5 font-semibold text-foreground">
                  {formatTime(backupObj?.last_at)}
                </dd>
              </div>
              <div className="rounded-lg border border-border px-3 py-2">
                <dt className="text-[11px] text-muted">副本检查</dt>
                <dd className="mt-0.5 font-semibold text-foreground">
                  {backupObj
                    ? `${backupHealthy ? '副本检查通过' : '待检查'}${backupAge !== null && backupAge > 48 * 3600 ? ' · 超过 48 小时' : ''}`
                    : '—'}
                </dd>
              </div>
            </dl>
            <p className="text-muted">
              核对最近 PostgreSQL 归档与配对私钥配置的存在性及完整性。
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">工件清理</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <label
                    className="font-medium text-foreground"
                    htmlFor="artifact-retention"
                  >
                    评审工件保留天数
                  </label>
                  <Input
                    className="h-8 w-24 text-xs"
                    disabled={!canEdit || pruneArtifacts.isPending}
                    id="artifact-retention"
                    max={3650}
                    min={7}
                    onChange={(e) => setDaysInput(e.target.value)}
                    step={1}
                    type="number"
                    value={daysInput}
                  />
                </div>
                <div className="text-[11px] text-muted">
                  {validDays
                    ? previewQuery.data
                      ? `${previewCount} 个候选目录 · ${(previewBytes / 1024 ** 2).toFixed(1)} MB`
                      : previewQuery.isPending
                        ? '正在计算候选目录…'
                        : '尚无可用预览'
                    : '请输入 7～3650 的整数'}
                </div>
              </div>
              {canEdit ? (
                <Button
                  disabled={
                    !validDays ||
                    !previewCount ||
                    previewQuery.isFetching ||
                    pruneArtifacts.isPending
                  }
                  onClick={() => setConfirmPruneOpen(true)}
                  size="sm"
                  type="button"
                  variant="destructive"
                >
                  <Trash2 className="mr-1 size-3.5" />
                  清理工件
                </Button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
              <div className="space-y-0.5">
                <div className="font-medium text-foreground">
                  已删除项目遗留目录
                </div>
                <div className="text-[11px] text-muted">
                  已删除项目待清理：{orphanCount ?? '未知'} 个任务目录
                </div>
              </div>
              {canEdit ? (
                <Button
                  disabled={!orphanCount || pruneOrphans.isPending}
                  onClick={() => setConfirmOrphanOpen(true)}
                  size="sm"
                  type="button"
                  variant="destructive"
                >
                  清理遗留目录
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 第二行：服务入口 + 部署配置 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">服务入口</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {addressesQuery.isPending ? (
              <Skeleton className="h-16 w-full" />
            ) : addressesQuery.data ? (
              <dl className="space-y-2">
                <div className="rounded-lg border border-border px-3 py-2">
                  <dt className="text-[11px] text-muted">GitLab 回调</dt>
                  <dd className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <code className="break-all font-mono text-[11px] text-foreground">
                      {String(
                        addressesQuery.data.webhook_url ??
                          addressesQuery.data.gitlab_webhook_url ??
                          '—',
                      )}
                    </code>
                    {addressesQuery.data.webhook_url ? (
                      <CopyButton
                        label="复制"
                        value={String(addressesQuery.data.webhook_url)}
                      />
                    ) : null}
                  </dd>
                </div>
                <div className="rounded-lg border border-border px-3 py-2">
                  <dt className="text-[11px] text-muted">管理入口</dt>
                  <dd className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <code className="break-all font-mono text-[11px] text-foreground">
                      {String(addressesQuery.data.management_url ?? '—')}
                    </code>
                    {addressesQuery.data.management_url ? (
                      <CopyButton
                        label="复制"
                        value={String(addressesQuery.data.management_url)}
                      />
                    ) : null}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-muted">暂未读取到服务入口地址。</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">部署配置</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {deploymentQuery.isPending ? (
              <Skeleton className="h-24 w-full" />
            ) : deploy ? (
              <>
                <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded border border-border px-2.5 py-1.5">
                    <dt className="text-[11px] text-muted">认证</dt>
                    <dd className="font-medium text-foreground">
                      {deploy.auth_mode === 'dev' ? '开发模式' : '受保护模式'}
                    </dd>
                  </div>
                  <div className="rounded border border-border px-2.5 py-1.5">
                    <dt className="text-[11px] text-muted">OCR 命令</dt>
                    <dd className="truncate font-mono text-foreground">
                      {String(deploy.ocr_command ?? '—')}
                    </dd>
                  </div>
                  <div className="rounded border border-border px-2.5 py-1.5">
                    <dt className="text-[11px] text-muted">默认超时</dt>
                    <dd className="font-medium text-foreground">
                      {deploy.timeout_seconds != null
                        ? `${String(deploy.timeout_seconds)} 秒`
                        : '—'}
                    </dd>
                  </div>
                  <div className="rounded border border-border px-2.5 py-1.5">
                    <dt className="text-[11px] text-muted">模型任务并发上限</dt>
                    <dd className="font-medium text-foreground">
                      {String(deploy.model_task_concurrency ?? '—')}
                    </dd>
                  </div>
                  <div className="rounded border border-border px-2.5 py-1.5">
                    <dt className="text-[11px] text-muted">单任务内部并发</dt>
                    <dd className="font-medium text-foreground">
                      {String(deploy.ocr_internal_concurrency ?? '—')}
                    </dd>
                  </div>
                  <div className="rounded border border-border px-2.5 py-1.5">
                    <dt className="text-[11px] text-muted">
                      评审语言 / 推理力度
                    </dt>
                    <dd className="font-medium text-foreground">
                      {String(deploy.review_language ?? '—')} /{' '}
                      {String(deploy.effort ?? '—')}
                    </dd>
                  </div>
                </dl>

                <div className="border-t border-border pt-2">
                  <button
                    className="flex w-full items-center justify-between text-left font-medium text-foreground"
                    onClick={() => setShowDeployNote((v) => !v)}
                    type="button"
                  >
                    <span>配置来源与应用方式</span>
                    <ChevronDown
                      className={`size-3.5 transition-transform ${showDeployNote ? 'rotate-180' : ''}`}
                    />
                  </button>
                  {showDeployNote ? (
                    <div className="mt-1.5 space-y-1 text-muted">
                      <p>
                        默认超时可由项目覆盖；实际任务并发见「运行与并发」，与单任务内部并发分别设置。
                      </p>
                      {deploy.source ? <p>{String(deploy.source)}</p> : null}
                      {deploy.restart ? <p>{String(deploy.restart)}</p> : null}
                    </div>
                  ) : null}
                </div>
              </>
            ) : (
              <p className="text-muted">暂未读取到部署配置摘要。</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 第三行：折叠数据对账与诊断包 + 管理操作审计快捷入口 */}
      <Card>
        <CardHeader className="pb-2">
          <button
            className="flex w-full items-center justify-between text-left"
            onClick={() => setShowReconciliation((v) => !v)}
            type="button"
          >
            <CardTitle className="text-sm">数据对账与诊断包</CardTitle>
            <ChevronDown
              className={`size-4 text-muted transition-transform ${showReconciliation ? 'rotate-180' : ''}`}
            />
          </button>
        </CardHeader>
        {showReconciliation ? (
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                disabled={reconciliationQuery.isFetching}
                onClick={() => void reconciliationQuery.refetch()}
                size="sm"
                type="button"
                variant="outline"
              >
                <RefreshCw
                  className={`mr-1 size-3.5 ${reconciliationQuery.isFetching ? 'animate-spin' : ''}`}
                />
                刷新对账
              </Button>
              <Button
                disabled={downloading}
                onClick={() => void handleDownloadDiagnostics()}
                size="sm"
                type="button"
              >
                <Download className="mr-1.5 size-3.5" />
                {downloading ? '导出中…' : '下载脱敏诊断包'}
              </Button>
            </div>

            {reconciliationQuery.isPending ? (
              <Skeleton className="h-16 w-full" />
            ) : recon ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-secondary/20 px-3 py-2">
                  <strong className="text-base text-foreground">
                    {Number(recon.issue_count ?? reconIssues.length)}
                  </strong>
                  <span>项待核对差异</span>
                  <span className="text-muted">
                    · 已检查 {Number(reconChecked.events ?? 0)} 个事件、
                    {Number(reconChecked.jobs ?? 0)} 个任务、
                    {Number(recon.orphan_artifact_directories ?? 0)}{' '}
                    个孤儿工件目录
                  </span>
                </div>
                {reconIssues.length === 0 ? (
                  <p className="text-muted">当前没有发现不一致。</p>
                ) : (
                  <ul className="space-y-1.5">
                    {reconIssues.map((issue, idx) => (
                      <li
                        className="flex flex-wrap items-center gap-2 rounded border border-border px-2.5 py-1.5"
                        key={`${String(issue.code ?? idx)}-${String(issue.object_id ?? idx)}`}
                      >
                        <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px]">
                          {String(issue.code ?? 'DIFF')}
                        </code>
                        <span>
                          {String(issue.object_type ?? '对象')} #
                          {String(issue.object_id ?? '—')} ·{' '}
                          {String(issue.detail ?? '')}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </CardContent>
        ) : null}
      </Card>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-2 py-3.5">
          <div>
            <div className="font-medium text-foreground">
              管理操作审计与配置历史
            </div>
            <p className="text-muted">
              查看平台全量操作审计日志或回滚项目/模型/飞书历史配置版本。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href="/audit-logs">打开操作日志</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/config-history">查看配置历史</Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 清理旧评审工件确认弹窗 */}
      <Dialog onOpenChange={setConfirmPruneOpen} open={confirmPruneOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认清理旧评审工件</DialogTitle>
            <DialogDescription>
              清理 {previewCount} 个超过 {daysNum}{' '}
              天的终态评审工件？任务和报告摘要保留；服务端会重新核验候选范围。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setConfirmPruneOpen(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={pruneArtifacts.isPending}
              onClick={() => void handleConfirmPrune()}
              type="button"
              variant="destructive"
            >
              确认清理
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 清理已删除项目遗留目录确认弹窗 */}
      <Dialog onOpenChange={setConfirmOrphanOpen} open={confirmOrphanOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认清理遗留目录</DialogTitle>
            <DialogDescription>
              将永久清理 {orphanCount ?? 0}{' '}
              个已删除项目关联的遗留任务目录；数据库记录不会恢复，正在使用的目录会跳过。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setConfirmOrphanOpen(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={pruneOrphans.isPending}
              onClick={() => void handleConfirmOrphan()}
              type="button"
              variant="destructive"
            >
              确认清理
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
