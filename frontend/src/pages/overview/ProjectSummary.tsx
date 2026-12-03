/** @description 项目对比与单项目类别表共用本期有效发现集合；仅切换范围和打开只读样本。 */
import { Table } from "antd";
import type { MouseEventHandler } from "react";
import { Link, useSearchParams } from "react-router-dom";

import type { ReviewQuality } from "../../api/effectiveness";
import { formatCategory } from "../../ui/format";

import { pendingQualitySampleHref } from "./qualityView";

type ComparisonRow = {
  key: string;
  label: string;
  total: number;
  unmarked: number;
  category?: string;
  projectId?: number;
};

/** 默认按待反馈数量排序，项目切换保留时间，样本下钻冻结统计窗口。 */
export function ProjectSummary({ quality, repositoryId, onOpenSamples }: {
  /** 缺失时不把历史问题数替代成反馈数。 */ quality?: ReviewQuality;
  /** 空值展示项目对比，其余展示该项目的发现类别。 */ repositoryId: string;
  /** 打开样本前记录入口，以便关闭时恢复焦点。 */ onOpenSamples: MouseEventHandler<HTMLAnchorElement>;
}) {
  const [params] = useSearchParams();
  const title = repositoryId ? "发现类别" : "项目对比";
  const rows = (repositoryId ? (quality?.categories ?? []).map<ComparisonRow>((row) => ({
    key: row.name, label: formatCategory(row.name), total: row.total, unmarked: row.unmarked, category: row.name,
  })) : (quality?.projects ?? []).map<ComparisonRow>((row) => ({
    key: String(row.id), label: row.name, total: row.total, unmarked: row.unmarked, projectId: row.id,
  }))).sort((left, right) => right.unmarked - left.unmarked || left.label.localeCompare(right.label) || left.key.localeCompare(right.key));

  function projectHref(projectId: number) {
    const next = new URLSearchParams(params);
    for (const key of [...next.keys()]) if (key.startsWith("sample_")) next.delete(key);
    next.set("repository_id", String(projectId));
    return `?${next}`;
  }

  return <section className="overview-panel overview-projects" aria-label={title}>
    <div className="section-head">
      <h2>{title}</h2>
      <Link className="overview-tasks-link" to={repositoryId ? `/jobs?repository_id=${encodeURIComponent(repositoryId)}` : "/jobs"}>查看评审任务</Link>
    </div>
    {!quality ? <p className="overview-empty">当前服务暂不提供分组统计</p> : <Table
      key={repositoryId || "all"} rowKey="key" tableLayout="fixed" size="small" showSorterTooltip={false}
      sortDirections={["descend", "ascend", "descend"]}
      pagination={{ pageSize: 5, hideOnSinglePage: true, showSizeChanger: false }}
      dataSource={rows} locale={{ emptyText: "本期暂无有效发现" }} columns={[
      { title: repositoryId ? "类别" : "项目", dataIndex: "label", width: "var(--comparison-name-width)",
        render: (_, row) => row.projectId === undefined ? row.label : <Link to={projectHref(row.projectId)} preventScrollReset>{row.label}</Link> },
      { title: "有效发现", dataIndex: "total", align: "right", width: "var(--comparison-total-width)", sorter: (left, right) => left.total - right.total },
      { title: "待反馈", dataIndex: "unmarked", align: "right", width: "var(--comparison-pending-width)", defaultSortOrder: "descend",
        sorter: (left, right) => left.unmarked - right.unmarked,
        render: (_, row) => row.unmarked > 0 ? <Link className="overview-pending" preventScrollReset onClick={onOpenSamples}
          aria-label={`查看${row.label}待反馈 ${row.unmarked} 条发现`}
          to={pendingQualitySampleHref(params, quality, { repositoryId: row.projectId, category: row.category })}>{row.unmarked}</Link> : 0 },
      { title: "处理率", key: "rate", align: "right", render: (_, row) => {
        if (row.total === 0) return <span aria-label="无样本">—</span>;
        const rate = Math.round((row.total - row.unmarked) / row.total * 100);
        return <span className="overview-comparison-rate">
          <span className="overview-bar-track" aria-hidden="true"><span style={{ width: `${rate}%` }} /></span>
          <span>{rate}%</span>
        </span>;
      } },
    ]} />}
  </section>;
}
