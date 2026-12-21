/** @description 同分母项目与类别处置分析；只呈现证据统计，不自动评判模型好坏。 */
import { Collapse, Segmented } from "antd";
import { useState } from "react";

import type { ReviewQuality } from "../../api/effectiveness";
import { ListTable } from "../../ui/ListTable";
import { formatCategory } from "../../ui/format";

import { qualityRatio } from "./qualityView";

/** 先按误报条数排序，低反馈样本不按比例排名。 */
export function QualityBreakdown({ quality }: {
  /** 缺失表示旧服务，不能伪造空样本。 */ quality?: ReviewQuality;
}) {
  const [mode, setMode] = useState("category");
  const rows = quality ? (mode === "category" ? (quality.categories).map((row) => ({ ...row, id: undefined })) : quality.projects)
    .map((row) => ({ ...row, key: row.id ?? row.name })) : [];
  return <section className="overview-panel quality-breakdown" aria-label="优化方向">
    <div className="section-head"><h2>优化方向</h2><Segmented aria-label="质量分析维度" value={mode} onChange={setMode} options={[{ value: "category", label: "按类别" }, { value: "project", label: "按项目" }]} /></div>
    {!quality ? <p>当前服务暂不提供质量分组，请升级 API。</p> : <ListTable rowKey="key" tableLayout="fixed" dataSource={rows} pagination={{ pageSize: 5, hideOnSinglePage: true, showSizeChanger: false }} scroll={{ x: 700 }} locale={{ emptyText: "本期暂无有效发现样本" }} columns={[
      { title: mode === "category" ? "类别" : "项目", key: "name", width: "22%", render: (_, row) => mode === "category" ? formatCategory(row.name) : row.name },
      { title: "发现", dataIndex: "total", key: "total", width: "13%" },
      { title: "已采纳", dataIndex: "helpful", key: "helpful", width: "13%" },
      { title: "误报", dataIndex: "false_positive", key: "false_positive", width: "13%" },
      { title: "暂不处理", dataIndex: "ignored", key: "ignored", width: "13%" },
      { title: "未评价", dataIndex: "unmarked", key: "unmarked", width: "13%" },
      { title: "误报占比", key: "rate", width: "13%", render: (_, row) => qualityRatio(row.false_positive, row.helpful + row.false_positive, 5) },
    ]} />}
    <Collapse ghost size="small" items={[{ key: "method", label: "分组统计口径", children: <p>按误报条数排序，不按小样本比例评优劣。暂不处理与未评价不参与误报比例分母；旧版修复标记按未评价处理。</p> }]} />
  </section>;
}
