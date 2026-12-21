/** @description 首页呈现同一服务端快照的反馈数量、全部发现占比和处理进度；不写入反馈或推断代码修复。 */
import { Collapse } from "antd";
import { Link, useSearchParams } from "react-router-dom";

import type { EffectivenessSnapshot } from "../../api/effectiveness";

import { QualityTrend } from "./QualityTrend";
import { feedbackSeries, qualityRatio, qualitySampleHref } from "./qualityView";

/** 同一 UTC 窗口下按当前反馈判断处理，不推断代码已经修复。 */
export function QualityOverview({ data, days, title = "评审反馈", hideSummary = false }: {
  /** 同一业务读取快照。 */ data: EffectivenessSnapshot;
  /** 当前 UTC 窗口。 */ days: number;
  /** 兼容父页范围，实际范围由 URL 和显式窗口沿用。 */ repositoryId: string;
  /** 区块名称，默认用于独立的评审反馈区。 */ title?: string;
  /** 首页图表版顶部已展示汇总卡时隐藏重复的四态数字行。 */ hideSummary?: boolean;
}) {
  const [params] = useSearchParams();
  const quality = data.quality;
  const counts = quality?.summary;
  const evaluated = counts ? counts.helpful + counts.false_positive : 0;
  return <section className={`overview-panel quality-overview${hideSummary ? " quality-overview-compact" : ""}`} aria-label={title}>
    <div className="section-head"><h2>{title}</h2>{!hideSummary && quality && counts &&
      <div className="quality-ratios"><Link to={qualitySampleHref(params, quality, { handling: "handled" })}>已处理 {counts.total - counts.unmarked} 条</Link><Link to={qualitySampleHref(params, quality)}>查看全部 {counts.total} 条发现</Link></div>}</div>
    {quality && counts ? <>
      {!hideSummary && <dl className="quality-facts">{feedbackSeries.map((series) => <div key={series.key}>
        <dt><i className={`quality-color-${series.key}`} />{series.label}</dt>
        <dd><Link to={qualitySampleHref(params, quality, { feedback: series.feedback })} aria-label={`查看${series.label} ${counts[series.key]} 条发现`}>{counts[series.key]}</Link><small>条</small>
          <span className="quality-fact-share">{counts.total > 0 ? `占 ${(counts[series.key] / counts.total * 100).toFixed(1)}%` : "—（无样本）"}</span>
        </dd>
      </div>)}</dl>}
      <QualityTrend quality={quality} days={days} compact={hideSummary} />
      <Collapse ghost items={[{ key: "method", label: "反馈统计口径", children: <>
        <p>占比以当前筛选范围内全部 {counts.total} 条有效发现为分母（含未评价），四舍五入保留 1 位小数。</p>
        <p>有效评价占比 {qualityRatio(evaluated, counts.total)}；误报占已评价 {qualityRatio(counts.false_positive, evaluated, 5)}。</p>
        <p>已采纳、误报和暂不处理均表示已处理，撤销后回到未评价。暂不处理不参与有效评价及误报占比分母，历史修复反馈按未评价处理；已处理不代表代码已修复。有效评价少于 5 条不展示误报比例，不代表模型准确率。</p>
        <p>趋势按发现产生日分组，展示当前反馈；后续补标会更新对应日期的数据。{days === 90 ? "从窗口首日起每 7 天汇总，末组按实际天数。" : "按 UTC 自然日统计。"}</p>
      </> }]} />
    </> : <p className="overview-empty">当前服务暂不提供反馈统计，请升级 API；缺失不代表零反馈。</p>}
    {quality && quality.unavailable_sources > 0 && <p role="alert">另有 {quality.unavailable_sources} 个来源记录待核实，当前反馈统计可能不完整。</p>}
  </section>;
}
