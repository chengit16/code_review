/** @description 发现价值反馈的三种互斥选择；不修改问题处置，旧修复标记不冒充价值评价。 */
import { Button, Input, Modal } from "antd";
import { Check } from "lucide-react";
import { useState } from "react";

/** 新评价仅表示价值，旧修复值保留为读取兼容。 */
export type FindingFeedbackChoice = "helpful" | "false_positive" | "ignored";
export type FindingVerdict = FindingFeedbackChoice | "fixed";

/** 价值反馈标签及业务边界；未评价与暂不处理分别统计。 */
export const findingFeedbackOptions = [
  { value: "helpful", label: "已采纳", title: "认可该发现并采纳处理" },
  { value: "false_positive", label: "误报", title: "发现不成立或判断错误，需填写理由" },
  { value: "ignored", label: "暂不处理", title: "知悉该发现，本次暂不处理" },
] as const;

export const FALSE_POSITIVE_REASON_MIN_LENGTH = 2;
export const FALSE_POSITIVE_REASON_MAX_LENGTH = 500;

/** 当前三类价值反馈均表示发现已处理；无反馈及旧修复值仍按待反馈处理。 */
export function isFindingHandled(marked?: FindingVerdict): boolean {
  return marked === "helpful" || marked === "false_positive" || marked === "ignored";
}

/** 反馈的最小事实；服务端继续验证当前来源及登录权限。 */
export interface FindingActionsProps {
  /** 原始发现索引，不使用筛选后的序号。 */ index: number;
  /** 当前人工评价，旧修复记录不选中任何价值按钮。 */ marked?: FindingVerdict;
  /** 已保存的反馈理由（如误报原因）。 */ reason?: string;
  /** 终态、权限和在途请求共同决定是否可提交。 */ canSubmit: boolean;
  /** 选择新评价或再次点击撤销当前评价；成功后由调用方重读事实。 */ onFeedback: (index: number, verdict: FindingFeedbackChoice | null, reason?: string) => void;
}

/** 同时只选中一项；再次点击撤销为未评价，标记误报时弹窗要求说明理由。 */
export function FindingActions({ index, marked, reason = "", canSubmit, onFeedback }: FindingActionsProps) {
  const [reasonModalOpen, setReasonModalOpen] = useState(false);
  const [draftReason, setDraftReason] = useState("");
  const [reasonError, setReasonError] = useState("");

  function handleOptionClick(value: FindingFeedbackChoice, selected: boolean) {
    if (selected) {
      onFeedback(index, null);
      return;
    }
    if (value === "false_positive") {
      setDraftReason(reason.trim());
      setReasonError("");
      setReasonModalOpen(true);
      return;
    }
    onFeedback(index, value);
  }

  function submitFalsePositive() {
    const trimmed = draftReason.trim();
    if (trimmed.length < FALSE_POSITIVE_REASON_MIN_LENGTH) {
      setReasonError(`请至少填写 ${FALSE_POSITIVE_REASON_MIN_LENGTH} 个字的误报理由`);
      return;
    }
    setReasonModalOpen(false);
    setReasonError("");
    onFeedback(index, "false_positive", trimmed);
  }

  return <div className="finding-feedback">
    <div className="finding-actions" role="group" aria-label={`发现 ${index + 1} 的反馈`}>
      {findingFeedbackOptions.map(({ value, label, title }) => {
        const selected = marked === value;
        return <Button key={value} size="small" aria-label={label} title={selected ? `${title}；再次点击撤销反馈` : title}
          aria-pressed={selected} type="default"
          className={`finding-action-btn${selected ? ` is-selected is-selected-${value}` : ""}`}
          icon={selected ? <Check size={13} /> : undefined}
          disabled={!canSubmit}
          onClick={() => handleOptionClick(value, selected)}>{label}</Button>;
      })}
    </div>
    {marked === "fixed" && <small className="finding-feedback-legacy">旧版“已修复”标记不计入价值评价，请按需重新评价。</small>}
    <Modal
      open={reasonModalOpen}
      title="标记为误报"
      okText="确认误报"
      cancelText="取消"
      destroyOnHidden
      onCancel={() => { setReasonModalOpen(false); setReasonError(""); }}
      onOk={submitFalsePositive}
    >
      <div className="finding-reason-modal">
        <Input.TextArea
          aria-label="误报理由"
          placeholder="请说明误报理由（如：上下文已做空值校验、业务预期行为、框架已自动处理等）"
          value={draftReason}
          autoSize={{ minRows: 3, maxRows: 6 }}
          maxLength={FALSE_POSITIVE_REASON_MAX_LENGTH}
          showCount
          status={reasonError ? "error" : undefined}
          onChange={(event) => {
            setDraftReason(event.target.value);
            if (reasonError && event.target.value.trim().length >= FALSE_POSITIVE_REASON_MIN_LENGTH) {
              setReasonError("");
            }
          }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              submitFalsePositive();
            }
          }}
        />
        {reasonError && <p className="form-error finding-reason-error" role="alert">{reasonError}</p>}
      </div>
    </Modal>
  </div>;
}
