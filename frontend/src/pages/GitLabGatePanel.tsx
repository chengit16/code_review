/**
 * @description 任务详情页的 MR 合并门禁面板
 *
 * 负责展示当前 MR 提交版本的 Commit Status 门禁结论、汇总评论同步状态与管理员放行操作；
 * 权限属性仅控制界面显隐，真实授权与版本校验由服务端完成。
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, Modal, Space, Tag } from "antd";
import { useState } from "react";

import { apiRequest } from "../api/client";
import type { GitLabGateState, ReviewJobDetail, SeverityLevel } from "../api/types";
import { formatTime } from "../ui/format";
import "../styles/repository-publication.css";

const DECISION_META: Record<GitLabGateState["decision"], { label: string; color: string }> = {
  pending: { label: "排队锁定中", color: "processing" },
  running: { label: "评审锁定中", color: "processing" },
  pass: { label: "门禁通过", color: "success" },
  blocked_findings: { label: "阻断合并", color: "error" },
  blocked_partial: { label: "部分完成（已阻断）", color: "error" },
  blocked_failed: { label: "评审失败（已阻断）", color: "error" },
  overridden: { label: "已由管理员放行", color: "warning" },
  superseded: { label: "版本已失效", color: "default" },
};

const SYNC_META: Record<GitLabGateState["sync_status"], { label: string; color: string }> = {
  pending: { label: "待同步", color: "processing" },
  sending: { label: "同步中", color: "processing" },
  synced: { label: "已同步", color: "success" },
  failed: { label: "同步失败", color: "error" },
  skipped: { label: "已跳过", color: "default" },
};

const SEVERITY_LABELS: Record<SeverityLevel, string> = {
  critical: "严重",
  high: "高危",
  medium: "中危",
  low: "低危",
};

const BLOCKING_DECISIONS = new Set(["blocked_findings", "blocked_partial", "blocked_failed"]);

/** GitLabGatePanel 组件参数。 */
export interface GitLabGatePanelProps {
  /** 内存管理口令。 */
  token: string;
  /** 已加载的任务详情。 */
  job: ReviewJobDetail;
  /** 控制管理员强制放行与撤销放行按钮显隐，服务端仍独立鉴权。 */
  canEdit: boolean;
  /** 控制重新同步门禁状态按钮显隐；默认跟随 canEdit。 */
  canResync?: boolean;
  /** 管理员强制放行成功后通知外层弹出跳转 GitLab 合并页确认框。 */
  onGateOverridden?: (updated: GitLabGateState) => void;
}

/** 展示 MR 合并门禁状态，并在阻断时为管理员提供带原因的强制放行与重同步入口。 */
export function GitLabGatePanel({ token, job, canEdit, canResync = canEdit, onGateOverridden }: GitLabGatePanelProps) {
  const gate = job.gitlab_gate;
  const client = useQueryClient();
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [reason, setReason] = useState("");
  const refresh = () => void client.invalidateQueries({ queryKey: ["job", String(job.id)] });

  const override = useMutation({
    mutationFn: (overrideReason: string) =>
      apiRequest<GitLabGateState>(token, `/api/jobs/${job.id}/gitlab-gate/override`, {
        method: "POST",
        body: JSON.stringify({ reason: overrideReason }),
      }),
    onSuccess: (updated) => {
      setOverrideOpen(false);
      setReason("");
      refresh();
      onGateOverridden?.(updated);
    },
  });

  const revoke = useMutation({
    mutationFn: () =>
      apiRequest<GitLabGateState>(token, `/api/jobs/${job.id}/gitlab-gate/revoke-override`, {
        method: "POST",
      }),
    onSuccess: () => {
      setRevokeOpen(false);
      refresh();
    },
  });

  const resync = useMutation({
    mutationFn: () =>
      apiRequest<GitLabGateState>(token, `/api/jobs/${job.id}/gitlab-gate/resync`, {
        method: "POST",
      }),
    onSuccess: refresh,
  });

  if (!gate) return null;

  const decisionMeta = DECISION_META[gate.decision] ?? { label: gate.decision, color: "default" };
  const syncMeta = SYNC_META[gate.sync_status] ?? { label: gate.sync_status, color: "default" };
  const summaryMeta = SYNC_META[gate.summary_sync_status] ?? {
    label: gate.summary_sync_status,
    color: "default",
  };
  const isCurrent = !job.superseded && gate.decision !== "superseded";
  const canOverride = canEdit && isCurrent && BLOCKING_DECISIONS.has(gate.decision);
  const canRevoke = canEdit && isCurrent && gate.decision === "overridden";
  const canResyncAction =
    canResync &&
    isCurrent &&
    (gate.sync_status === "failed" ||
      gate.sync_status === "skipped" ||
      gate.summary_sync_status === "failed");
  const shortSha = gate.head_sha.slice(0, 8);
  const trimmedReason = reason.trim();
  const actionError = override.error || revoke.error || resync.error;

  return (
    <section className="section gitlab-gate-panel" data-decision={gate.decision} aria-label="MR 合并门禁">
      <div className="section-head gitlab-gate-head">
        <Space size="small" wrap>
          <h2>MR 合并门禁</h2>
          <Tag color={decisionMeta.color}>{decisionMeta.label}</Tag>
          <Tag className="mono">{shortSha}</Tag>
          {gate.pipeline_id != null && <Tag>Pipeline #{gate.pipeline_id}</Tag>}
        </Space>
        <Space size="small" wrap>
          {canResyncAction && (
            <Button size="small" disabled={resync.isPending} loading={resync.isPending} onClick={() => resync.mutate()}>
              重新同步状态
            </Button>
          )}
          {canRevoke && (
            <Button size="small" disabled={revoke.isPending} onClick={() => setRevokeOpen(true)}>
              撤销放行
            </Button>
          )}
          {canOverride && (
            <Button size="small" type="primary" danger onClick={() => setOverrideOpen(true)}>
              强制放行当前提交
            </Button>
          )}
        </Space>
      </div>

      <p className="gitlab-gate-description">{gate.desired_description}</p>

      <div className="gitlab-gate-meta">
        <span className="gitlab-gate-meta-item">
          <span className="gitlab-gate-meta-label">阻断级别</span>
          <strong>{gate.block_severities.map((level) => SEVERITY_LABELS[level]).join(" / ")}</strong>
        </span>
        <span className="gitlab-gate-meta-item">
          <span className="gitlab-gate-meta-label">Commit Status</span>
          <Tag color={syncMeta.color}>{syncMeta.label}</Tag>
          {gate.synced_at && <span className="gitlab-gate-meta-time">{formatTime(gate.synced_at)}</span>}
        </span>
        {gate.summary_enabled && (
          <span className="gitlab-gate-meta-item">
            <span className="gitlab-gate-meta-label">MR 汇总评论</span>
            <Tag color={summaryMeta.color}>{summaryMeta.label}</Tag>
            {gate.summary_synced_at && <span className="gitlab-gate-meta-time">{formatTime(gate.summary_synced_at)}</span>}
          </span>
        )}
      </div>

      {gate.decision === "overridden" && gate.override_reason && (
        <Alert
          type="warning"
          showIcon
          title={`已由 ${gate.override_by ?? "管理员"} 强制放行（仅对提交 ${shortSha} 生效）`}
          description={`放行原因：${gate.override_reason}${gate.override_at ? ` · ${formatTime(gate.override_at)}` : ""}`}
        />
      )}

      {gate.sync_error && (
        <Alert type="error" showIcon title={`门禁状态同步异常：${gate.sync_error}`} />
      )}
      {gate.summary_error && (
        <Alert type="error" showIcon title={`MR 汇总评论同步异常：${gate.summary_error}`} />
      )}
      {actionError && <Alert type="error" showIcon title={actionError.message} />}

      <Modal
        open={overrideOpen}
        title={`强制放行 MR !${gate.mr_iid}（${shortSha}）`}
        okText="确认放行"
        cancelText="取消"
        okButtonProps={{
          danger: true,
          disabled: trimmedReason.length < 2 || override.isPending,
          loading: override.isPending,
        }}
        onCancel={() => {
          if (!override.isPending) setOverrideOpen(false);
        }}
        onOk={() => override.mutate(trimmedReason)}
      >
        <p className="gitlab-gate-modal-note">
          放行后将把 GitLab Commit Status 更新为通过并记入审计日志；该放行仅绑定提交 <code>{shortSha}</code>，MR 有新提交时会自动失效并重新触发门禁。
        </p>
        <Input.TextArea
          aria-label="放行原因"
          rows={3}
          maxLength={500}
          showCount
          placeholder="请填写放行原因（如：确认误报 / 紧急热修已复核，至少 2 个字）"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </Modal>

      <Modal
        open={revokeOpen}
        title={`撤销放行 MR !${gate.mr_iid}（${shortSha}）`}
        okText="确认撤销"
        cancelText="取消"
        okButtonProps={{ loading: revoke.isPending }}
        onCancel={() => {
          if (!revoke.isPending) setRevokeOpen(false);
        }}
        onOk={() => revoke.mutate()}
      >
        <p>撤销后将恢复为原阻断门禁状态，并重新向 GitLab 同步失败状态。</p>
      </Modal>
    </section>
  );
}
