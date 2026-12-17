'use client';

import { RefreshCw, ShieldAlert, ShieldCheck, Undo2 } from 'lucide-react';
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
import {
  useOverrideGitlabGate,
  useResyncGitlabGate,
  useRevokeGitlabGateOverride,
} from '../api/mutations';

export interface GitlabGateInfo {
  decision?: string | null;
  status?: string | null;
  sync_status?: string | null;
  summary_sync_status?: string | null;
  desired_description?: string | null;
  reason?: string | null;
  block_reason?: string | null;
  block_severities?: string[] | null;
  override_reason?: string | null;
  override_by?: string | null;
  override_at?: string | null;
  overridden_at?: string | null;
  synced_at?: string | null;
  sync_error?: string | null;
  summary_error?: string | null;
  last_error?: string | null;
  [key: string]: unknown;
}

export interface JobGatePanelProps {
  jobId: number;
  gate: GitlabGateInfo | null | undefined;
  canEdit: boolean;
  canResync: boolean;
  onGateOverridden?: (decision: string) => void;
}

const DECISION_LABELS: Record<
  string,
  {
    label: string;
    variant: 'success' | 'destructive' | 'warning' | 'secondary';
  }
> = {
  pass: { label: '门禁通过', variant: 'success' },
  overridden: { label: '已人工放行', variant: 'warning' },
  blocked_findings: { label: '存在阻断发现', variant: 'destructive' },
  blocked_partial: { label: '部分覆盖阻断', variant: 'destructive' },
  blocked_failed: { label: '评审失败阻断', variant: 'destructive' },
  pending: { label: '等待评审完成', variant: 'secondary' },
  not_applicable: { label: '未启用门禁', variant: 'secondary' },
};

/** GitLab Commit Status 门禁面板：支持重新同步、强制放行（必填理由）与撤销放行。 */
export function JobGatePanel({
  jobId,
  gate,
  canEdit,
  canResync,
  onGateOverridden,
}: JobGatePanelProps) {
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const resync = useResyncGitlabGate();
  const override = useOverrideGitlabGate();
  const revoke = useRevokeGitlabGateOverride();

  if (!gate?.decision || gate.decision === 'not_applicable') {
    return null;
  }

  const decision = String(gate.decision);
  const badgeMeta = DECISION_LABELS[decision] ?? {
    label: decision,
    variant: 'secondary' as const,
  };
  const isBlocked = decision.startsWith('blocked_');
  const isOverridden = decision === 'overridden';

  async function handleResync() {
    setActionError(null);
    try {
      await resync.mutateAsync(jobId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '重新同步门禁失败');
    }
  }

  async function handleOverrideSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 2) {
      setActionError('强制放行理由至少填写 2 个字符');
      return;
    }
    setActionError(null);
    try {
      await override.mutateAsync({ jobId, reason: trimmed });
      setOverrideOpen(false);
      setReason('');
      onGateOverridden?.('overridden');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '强制放行失败');
    }
  }

  async function handleRevoke() {
    if (!window.confirm('确认撤销人工放行并重新按当前评审结论计算门禁？')) {
      return;
    }
    setActionError(null);
    try {
      await revoke.mutateAsync(jobId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '撤销放行失败');
    }
  }

  return (
    <>
      <Card
        className={
          isBlocked
            ? 'border-danger/40 bg-danger/5'
            : 'border-border bg-surface'
        }
      >
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <div className="flex items-center gap-2">
            {isBlocked ? (
              <ShieldAlert className="size-4 text-danger" />
            ) : (
              <ShieldCheck className="size-4 text-success" />
            )}
            <CardTitle className="text-sm">GitLab 合并门禁</CardTitle>
            <Badge variant={badgeMeta.variant}>{badgeMeta.label}</Badge>
            {gate.sync_status ? (
              <Badge variant="outline">
                状态同步：{String(gate.sync_status)}
              </Badge>
            ) : null}
            {gate.summary_sync_status ? (
              <Badge variant="outline">
                汇总评论：{String(gate.summary_sync_status)}
              </Badge>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canResync ? (
              <Button
                disabled={resync.isPending}
                onClick={handleResync}
                size="sm"
                variant="outline"
              >
                <RefreshCw className="mr-1.5 size-3.5" />
                {resync.isPending ? '同步中…' : '重新同步状态'}
              </Button>
            ) : null}
            {canEdit && isBlocked ? (
              <Button
                onClick={() => {
                  setActionError(null);
                  setOverrideOpen(true);
                }}
                size="sm"
                variant="destructive"
              >
                强制放行
              </Button>
            ) : null}
            {canEdit && isOverridden ? (
              <Button
                disabled={revoke.isPending}
                onClick={handleRevoke}
                size="sm"
                variant="outline"
              >
                <Undo2 className="mr-1.5 size-3.5" />
                {revoke.isPending ? '撤销中…' : '撤销放行'}
              </Button>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="space-y-1.5 text-xs text-muted">
          {gate.desired_description || gate.block_reason || gate.reason ? (
            <p className="text-foreground">
              判定说明：
              {String(
                gate.desired_description ?? gate.block_reason ?? gate.reason,
              )}
            </p>
          ) : null}
          {Array.isArray(gate.block_severities) &&
          gate.block_severities.length > 0 ? (
            <p>阻断级别：{gate.block_severities.join(' / ')}</p>
          ) : null}
          {isOverridden && gate.override_reason ? (
            <p className="text-warning">
              放行原因：{String(gate.override_reason)}
              {gate.override_by
                ? `（操作人：${String(gate.override_by)}${gate.override_at || gate.overridden_at ? ` · ${String(gate.override_at ?? gate.overridden_at)}` : ''}）`
                : ''}
            </p>
          ) : null}
          {gate.sync_error || gate.last_error ? (
            <p className="text-danger" role="alert">
              状态同步异常：{String(gate.sync_error ?? gate.last_error)}
            </p>
          ) : null}
          {gate.summary_error ? (
            <p className="text-danger" role="alert">
              汇总评论异常：{String(gate.summary_error)}
            </p>
          ) : null}
          {actionError ? (
            <p className="text-danger" role="alert">
              {actionError}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Dialog onOpenChange={setOverrideOpen} open={overrideOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>强制放行 MR 门禁</DialogTitle>
            <DialogDescription>
              放行后将向 GitLab 写入通过状态并记入操作日志，请说明人工核验依据。
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={handleOverrideSubmit}>
            <div className="space-y-1.5">
              <label
                className="block text-xs font-medium text-foreground"
                htmlFor="gate-override-reason"
              >
                放行理由（至少 2 个字符）
              </label>
              <textarea
                className="min-h-24 w-full rounded-lg border border-input bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
                id="gate-override-reason"
                onChange={(e) => setReason(e.target.value)}
                placeholder="例如：阻断发现已由研发线下确认属误报，且已补充单测验证"
                required
                value={reason}
              />
            </div>
            {actionError ? (
              <p className="text-xs text-danger" role="alert">
                {actionError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                onClick={() => setOverrideOpen(false)}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button
                disabled={override.isPending || reason.trim().length < 2}
                type="submit"
                variant="destructive"
              >
                {override.isPending ? '提交中…' : '确认强制放行'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
