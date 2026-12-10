/** @description 项目首页的业务数据展示；统计由父页统一筛选和读取，不操作问题状态。 */
import { Button, Collapse, Popover } from "antd";
import type { MouseEventHandler } from "react";
import { Link, useSearchParams } from "react-router-dom";

import type { EffectivenessSnapshot } from "../api/effectiveness";

import { DiagnosisDetails, QualityDetails } from "./overview/OverviewDetails";
import { ProjectSummary } from "./overview/ProjectSummary";
import { ReviewDashboard } from "./overview/ReviewDashboard";
import { pendingQualitySampleHref, qualityRatio } from "./overview/qualityView";

/** 期间流量与当前存量分开标注；人工标记修复不是系统验收结论。 */
export function ReviewEffectivenessSection({ data, days, repositoryId, onOpenSamples, token }: {
  /** 同一次业务读取快照。 */ data: EffectivenessSnapshot;
  /** 当前 UTC 统计窗口。 */ days: number;
  /** 空值表示全部项目，导航沿用当前项目范围。 */ repositoryId: string;
  /** 打开样本前记录入口，以便关闭时恢复焦点。 */ onOpenSamples: MouseEventHandler<HTMLAnchorElement>;
  /** 失败任务下钻沿用管理台会话。 */ token: string;
}) {
  const summary = data.summary;
  const [params] = useSearchParams();
  const quality = data.quality;
  const counts = quality?.summary;
  const handled = counts ? counts.total - counts.unmarked : 0;
  if (data.dashboard && quality) return <ReviewDashboard
    data={data} dashboard={data.dashboard} quality={quality} days={days} repositoryId={repositoryId}
    onOpenSamples={onOpenSamples} token={token}
  />;
  return <section className="overview-analytics" aria-label="项目数据">
    <section className="overview-kpis" aria-label="项目核心指标">
      <div><span>本期评审数</span><strong>{summary.reviews}</strong></div>
      <div><span>有效发现</span><strong>{counts?.total ?? "—"}</strong></div>
      <div><span>待反馈发现</span>{quality && counts && counts.unmarked > 0
        ? <Link to={pendingQualitySampleHref(params, quality)} preventScrollReset onClick={onOpenSamples} aria-label={`查看待反馈 ${counts.unmarked} 条发现`}><strong>{counts.unmarked}</strong></Link>
        : <strong>{counts?.unmarked ?? "—"}</strong>}</div>
      <div><span>反馈处理率</span>{counts && counts.total > 0
        ? <Popover trigger={["hover", "focus", "click"]} content={`已处理 ${handled} 条，共 ${counts.total} 条有效发现`}>
          <Button className="overview-rate-button" type="text" aria-label={`反馈处理率 ${qualityRatio(handled, counts.total)}`}><strong>{Math.round(handled / counts.total * 100)}%</strong></Button>
        </Popover>
        : <strong aria-label={counts ? "无样本" : "统计不可用"}>—</strong>}</div>
    </section>
    <ProjectSummary quality={quality} repositoryId={repositoryId} onOpenSamples={onOpenSamples} />
    <QualityDetails data={data} days={days} repositoryId={repositoryId} />
    <Collapse items={[{ key: "diagnostics", label: "展开问题诊断", children: <section className="overview-diagnostics" aria-label="问题诊断">
      <DiagnosisDetails kind="severity" data={data} repositoryId={repositoryId} />
    </section> }]} />
    <Collapse className="overview-analysis" items={[{ key: "details", label: "更多效果分析与统计口径", children: <>
      <dl className="overview-extra-facts"><div><dt>生成 / 发布</dt><dd>{summary.generated} / {summary.published}</dd><small>发布仅指 GitLab 行内评论成功</small></div>
        <div><dt>人工反馈误报率</dt><dd>{summary.feedback_marked >= 5 ? `${Math.round(summary.false_positive / summary.feedback_marked * 100)}%` : "数据不足"}</dd><small>{summary.false_positive} / {summary.feedback_marked} 条已采纳或误报评价，至少 5 条才展示比例</small></div>
        <div><dt>本期其他记录</dt><dd>失败评审 {summary.failed_reviews} 次 · 历史问题忽略 {summary.ignored} 个</dd></div></dl>
      <p>本期评审按完成时间统计，包含完成、覆盖不完整、失败和跳过的任务，不等于成功评审数。主要反馈指标按当前有效发现逐条计数。</p>
      <p>修复数来自本期关闭且当前仍为已修复的人工标记（含批量操作），不代表系统已验证代码修复；未再次出现不会自动计为修复。<Link to="/issues?status=all">历史问题与修复记录</Link>保留独立处置，不与主要反馈进度混算。</p>
      <p>质量分析仅统计当前终态评审的有效发现：初审按完成时间，补审主发现按来源出现时间入窗；不计历史尝试、候选重复来源或初审镜像。未评价、暂不处理及历史修复反馈不参与误报占比分母，不能把其余反馈自动称为准确率。优化方向按同集合发现类别归类，不推断单条规则效果。</p>
    </> }]} />
  </section>;
}
