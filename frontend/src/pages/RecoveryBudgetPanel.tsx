/** @description 单任务补审额度与人工授权；只保存额度审计，不创建评审或自动付费重试。 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, InputNumber, Modal, Space } from "antd";
import { useState } from "react";

import { ApiError } from "../api/client";
import { recoveryReason, setRecoveryBudget } from "../api/reviewRecovery";
import type { BudgetAuthorization, BudgetGate, RecoveryBudget } from "../api/reviewRecovery";

/** 安全数值解释预算前瞻保护；不展示外部 warnings 正文。 */
export function BudgetGateNote({ gate }: {
  /** 已核对的整数诊断，不含原始响应。 */ gate: BudgetGate;
}) {
  return <p className="coverage-note">预算保护：已用 {gate.used_tokens} + 下一组预估 {gate.group_estimate_tokens} = {gate.projected_tokens} Token，超过本批上限 {gate.budget_tokens}。</p>;
}

/** 管理员按冻结版本调整额度；冲突时可原地刷新最新额度并保留原因草稿。 */
export function RecoveryBudgetPanel({ token, jobId, budget, canEdit }: {
  /** 仅内存会话凭据。 */ token: string;
  /** 累计额度对应的任务。 */ jobId: number;
  /** 服务端累计批准事实。 */ budget: RecoveryBudget;
  /** 仅控制入口，后端仍验证管理员。 */ canEdit: boolean;
}) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<BudgetAuthorization | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (payload: BudgetAuthorization) => setRecoveryBudget(token, jobId, payload),
    onSuccess: async () => {
      setDraft(null);
      setSaved(true);
      await client.invalidateQueries({ queryKey: ["recovery-eligibility", jobId] });
    },
  });
  const isConflict = save.error instanceof ApiError && save.error.status === 409;
  const valid = Boolean(
    draft &&
    Number.isInteger(draft.max_batches) &&
    draft.max_batches >= Math.max(1, budget.used_batches) &&
    draft.max_batches <= 100 &&
    Number.isInteger(draft.max_total_tokens) &&
    draft.max_total_tokens >= Math.max(1, budget.committed_tokens) &&
    draft.max_total_tokens <= 100_000_000 &&
    draft.reason.trim().length > 0 &&
    draft.reason.length <= 500,
  );
  return <div className="coverage-note">
    <h3>本任务补审额度</h3>
    <p>已用 {budget.used_batches}/{budget.max_batches} 批 · 累计批准 {budget.committed_tokens}/{budget.max_total_tokens} Token · 最低启动参考 {budget.minimum_start_tokens || "未知"} Token</p>
    {budget.previous_gate && <BudgetGateNote gate={budget.previous_gate} />}
    {canEdit && <Button size="small" onClick={() => { setDraft({ expected_version: budget.authorization_version, max_batches: budget.max_batches, max_total_tokens: budget.max_total_tokens, reason: "" }); setSaved(false); save.reset(); }}>调整补审额度</Button>}
    {saved && <p role="status">额度已保存，可继续发起补审。</p>}
    {draft && <Modal
      open
      title={`调整任务 #${jobId} 补审额度`}
      okText="保存额度"
      cancelText="取消"
      confirmLoading={save.isPending}
      okButtonProps={{ disabled: !valid || isConflict }}
      onCancel={() => { if (!save.isPending) setDraft(null); }}
      onOk={() => { if (draft && valid) save.mutate(draft); }}
      destroyOnHidden
    >
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        <div className="recovery-budget-fields">
          <label>累计补审批次上限<InputNumber min={Math.max(1, budget.used_batches)} max={100} precision={0} style={{ width: "100%" }} value={draft.max_batches} onChange={(value) => setDraft({ ...draft, max_batches: Number(value ?? 0) })} disabled={save.isPending} /></label>
          <label>累计批准 Token 上限<InputNumber min={Math.max(1, budget.committed_tokens)} max={100_000_000} precision={0} style={{ width: "100%" }} value={draft.max_total_tokens} onChange={(value) => setDraft({ ...draft, max_total_tokens: Number(value ?? 0) })} disabled={save.isPending} /></label>
          <label className="recovery-budget-reason" htmlFor={`budget-reason-${jobId}`}>调整原因<Input.TextArea id={`budget-reason-${jobId}`} aria-label="调整原因" rows={3} maxLength={500} showCount value={draft.reason} onChange={(event) => setDraft({ ...draft, reason: event.target.value })} disabled={save.isPending} /></label>
        </div>
        {save.error && <Alert
          type="error"
          showIcon
          title={save.error instanceof ApiError && save.error.code ? recoveryReason(save.error.code) : save.error.message}
          action={isConflict ? <Button size="small" onClick={async () => {
            await client.invalidateQueries({ queryKey: ["recovery-eligibility", jobId] });
            setDraft((current) => current ? { ...current, expected_version: budget.authorization_version, max_batches: Math.max(current.max_batches, budget.max_batches), max_total_tokens: Math.max(current.max_total_tokens, budget.max_total_tokens) } : null);
            save.reset();
          }}>刷新最新额度</Button> : undefined}
        />}
      </Space>
    </Modal>}
  </div>;
}
