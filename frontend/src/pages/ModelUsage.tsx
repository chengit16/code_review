/** @description 展示 OCR 返回的实际 Token 用量与按运行时单价计算的预估费用。 */

import type { ReviewJobDetail } from "../api/types";
import { formatCost } from "../ui/format";

/** 旧结果未给出合计时，只有输入和输出都存在才能相加。 */
export function modelUsageTotal(result: ReviewJobDetail["result"]) {
  const usage = result?.usage;
  return usage?.total_tokens ?? (
    usage?.input_tokens != null && usage.output_tokens != null
      ? usage.input_tokens + usage.output_tokens : null
  );
}

/** 缺失的用量或单价保持“未提供”，不从预算、模型名称或当前配置推算历史费用。 */
export function ModelUsage({ result, compact = false }: {
  /** 当前尝试的服务端安全结果。 */ result: ReviewJobDetail["result"];
  /** 执行页侧栏以简短行对齐数值。 */ compact?: boolean;
}) {
  if (!result && !compact) return null;
  const usage = result?.usage;
  const cost = result?.estimated_cost;
  const formatTokens = (value: number | null | undefined) => value == null ? "未提供" : value.toLocaleString("zh-CN");
  return <section className={`section detail-insight-card model-usage${compact ? " model-usage-compact" : ""}`}>
    <div className="section-head"><h2>{compact ? "初审用量与费用" : "模型用量"}</h2></div>
    <div className="model-usage-grid">
      <div><span>输入 Token</span><strong>{formatTokens(usage?.input_tokens)}</strong></div>
      <div><span>输出 Token</span><strong>{formatTokens(usage?.output_tokens)}</strong></div>
      <div><span>合计 Token</span><strong>{formatTokens(modelUsageTotal(result))}</strong></div>
      <div><span>预估费用</span><strong>{cost ? formatCost(cost) : "未提供"}</strong></div>
    </div>
    <p className="model-usage-note">{cost ? "按本次评审开始时的输入、输出单价估算；实际账单可能包含缓存、阶梯价或其他计费项。" : "OCR 未返回完整输入、输出用量，或本次评审未配置单价，无法估算费用。"}</p>
  </section>;
}
