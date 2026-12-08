/** @description 以可换行的顺序展示方案中已配置的 Agent 步骤。 */

import { agentNodeLabels } from "../../api/agentCapabilities";
import type { AgentNode } from "../../api/agentCapabilities";
import "./agentCapabilities.css";

/** 基础步骤和可选步骤按实际执行顺序展示。 */
export function AgentStepSequence({ steps, variant = "inline" }: {
  /** 已配置的可选步骤，使用保存时的顺序。 */ steps: readonly AgentNode[];
  /** 胶囊步骤链样式，适用于执行预览卡片。 */ variant?: "inline" | "chips";
}) {
  const labels = ["读取差异", "自动上下文", ...steps.map((step) => agentNodeLabels[step]), "评审与证据校验", "保存结果"];
  return <ol className={variant === "chips" ? "agent-step-sequence agent-step-sequence-chips" : "agent-step-sequence"} aria-label="执行顺序">
    {labels.map((label, index) => <li key={label}>
      {variant === "chips" ? <span className="agent-step-chip"><span className="agent-step-num" aria-hidden="true">{index + 1}</span>{label}</span> : label}
    </li>)}
  </ol>;
}
