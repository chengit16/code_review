/** @description 以可换行的顺序展示方案中已配置的 Agent 步骤。 */

import { agentNodeLabels } from "../../api/agentCapabilities";
import type { AgentNode } from "../../api/agentCapabilities";
import "./agentCapabilities.css";

/** 基础步骤和可选步骤按实际执行顺序展示。 */
export function AgentStepSequence({ steps, variant = "inline" }: {
  /** 已配置的可选步骤，使用保存时的顺序。 */ steps: readonly AgentNode[];
  /** 步骤链外观：inline 纯文本、chips 胶囊、steps 编号圆点。 */ variant?: "inline" | "chips" | "steps";
}) {
  const labels = ["读取差异", "自动上下文", ...steps.map((step) => agentNodeLabels[step]), "评审与证据校验", "保存结果"];
  const cls = variant === "steps"
    ? "agent-step-sequence agent-step-sequence-steps"
    : variant === "chips"
      ? "agent-step-sequence agent-step-sequence-chips"
      : "agent-step-sequence";
  return <ol className={cls} aria-label="执行顺序">
    {labels.map((label, index) => <li key={label}>
      {variant === "steps"
        ? <span className="agent-step-node"><span className="agent-step-circle" aria-hidden="true">{index + 1}</span><span>{label}</span></span>
        : variant === "chips"
          ? <span className="agent-step-chip"><span className="agent-step-num" aria-hidden="true">{index + 1}</span>{label}</span>
          : label}
    </li>)}
  </ol>;
}
