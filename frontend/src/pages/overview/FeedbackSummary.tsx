/** @description 首屏反馈与项目比较共用当前有效发现聚合，仅提供范围切换和明细入口。 */
import { Table, Tooltip } from "antd";
import type { TableColumnsType } from "antd";
import { useId } from "react";
import type { MouseEventHandler, ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";

import type { ReviewQuality } from "../../api/effectiveness";

import { feedbackSeries, pendingQualitySampleHref, qualitySampleHref } from "./qualityView";

type ProjectFeedback = ReviewQuality["projects"][number];
type Feedback = typeof feedbackSeries[number];

const feedbackMetrics = feedbackSeries.map((series) => ({
  ...series,
  label: series.key === "unmarked" ? "未反馈" : series.label,
}));
const feedbackLegend = [...feedbackMetrics.slice(-1), ...feedbackMetrics.slice(0, -1)];

/** 显示四种互斥反馈；总览、项目表和明细使用同一时间窗。 */
export function FeedbackSummary({ quality, days, onOpenSamples, trend }: {
  /** 当前项目及时间范围内的聚合。 */ quality: ReviewQuality;
  /** 当前统计天数，写入项目下钻链接。 */ days: number;
  /** 已选统计范围的反馈趋势。 */ trend?: ReactNode;
  /** 保存未反馈抽屉的焦点入口。 */ onOpenSamples: MouseEventHandler<HTMLAnchorElement>;
}) {
  const [params] = useSearchParams();
  const feedbackTitle = useId();
  const projectsTitle = useId();
  const { summary, projects } = quality;

  function renderCount(series: Feedback, count: number, project?: ProjectFeedback) {
    if (!count) return <span className="feedback-zero">0</span>;
    const pending = series.key === "unmarked";
    const href = pending
      ? pendingQualitySampleHref(params, quality, { repositoryId: project?.id })
      : qualitySampleHref(params, quality, { repositoryId: project?.id, feedback: series.feedback });
    const label = `${project ? `${project.name} ` : ""}${series.label} ${count.toLocaleString()} 条`;
    return <Link to={href} aria-label={label} preventScrollReset={pending} onClick={pending ? onOpenSamples : undefined}>
      {count.toLocaleString()}
    </Link>;
  }

  function projectHref(project: ProjectFeedback) {
    const next = new URLSearchParams(params);
    for (const name of [...next.keys()]) {
      if (name.startsWith("sample_") || name.startsWith("failure_")) next.delete(name);
    }
    next.set("days", String(days));
    next.set("repository_id", String(project.id));
    return `?${next}`;
  }

  const columns: TableColumnsType<ProjectFeedback> = [
    { title: "项目", dataIndex: "name", rowScope: "row", width: "var(--feedback-project-width)",
      render: (_, project) => <Link to={projectHref(project)} preventScrollReset>{project.name}</Link> },
    ...feedbackLegend.map((series): TableColumnsType<ProjectFeedback>[number] => ({
      title: series.label, key: series.key, align: "right",
      sorter: (first, second) => first[series.key] - second[series.key],
      defaultSortOrder: series.key === "unmarked" ? "descend" : undefined,
      render: (_, project) => renderCount(series, project[series.key], project),
    })),
    { title: "合计", dataIndex: "total", align: "right",
      sorter: (first, second) => first.total - second.total,
      render: (count: number) => count.toLocaleString() },
  ];

  const handledCount = Math.max(0, summary.total - summary.unmarked);
  return <div className="overview-feedback-pair">
    <section className="dashboard-panel feedback-summary" aria-labelledby={feedbackTitle}>
      <header>
        <h2 id={feedbackTitle}>评审反馈</h2>
        <div className="feedback-head-meta">
          <Link to={qualitySampleHref(params, quality)}>查看全部发现 →</Link>
        </div>
      </header>
      <div className="feedback-distribution">
      <div className="feedback-ring" style={{
        background: summary.total > 0
          ? `conic-gradient(var(--feedback-handled) 0 ${handledCount / summary.total * 100}%, var(--feedback-unmarked) 0)`
          : undefined,
      }}>
        <Link to={qualitySampleHref(params, quality, { handling: "handled" })} aria-label={`已处理 ${handledCount} 条`}>
          <strong>{handledCount.toLocaleString()} / {summary.total.toLocaleString()}</strong><span>已处理</span>
        </Link>
      </div>
      <dl className="feedback-metrics">{feedbackLegend.map((series) => {
        const count = summary[series.key];
        const pendingHighlight = series.key === "unmarked" && count > 0;
        return <div className="feedback-metric" key={series.key} data-feedback={series.key}>
          <dt>{series.label}</dt>
          <div className="feedback-metric-values">
            <dd className="feedback-count">{pendingHighlight
              ? <Link to={pendingQualitySampleHref(params, quality)} aria-label={`${series.label} ${count.toLocaleString()} 条`} preventScrollReset onClick={onOpenSamples}>{count.toLocaleString()} 条待反馈 ›</Link>
              : renderCount(series, count)}</dd>
            {count > 0 && !pendingHighlight && summary.total > 0 && <dd className="feedback-share"><Tooltip title={`${count.toLocaleString()} / ${summary.total.toLocaleString()} 条有效发现`}>
              <span>{(count / summary.total * 100).toFixed(1)}%</span>
            </Tooltip></dd>}
          </div>
        </div>;
      })}</dl>
      </div>
      {quality.unavailable_sources > 0 && <p className="feedback-source-note">{quality.unavailable_sources} 条记录缺少可核对的来源。</p>}
    </section>
    {trend}
    <section className="dashboard-panel feedback-projects" aria-labelledby={projectsTitle}>
      <header><h2 id={projectsTitle}>按项目查看</h2><span className="feedback-total">近 {days} 天</span></header>
      <div className="feedback-table">
        <Table key={params.get("repository_id") ?? "all"} rowKey="id" dataSource={projects}
          columns={columns} size="small" tableLayout="fixed" showSorterTooltip={false} scroll={{ x: 348 }}
          sortDirections={["descend", "ascend", "descend"]}
          pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
          locale={{ emptyText: "所选范围暂无有效发现" }} />
      </div>
    </section>
  </div>;
}
