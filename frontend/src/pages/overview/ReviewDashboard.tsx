/** @description 图表版项目总览，使用已持久化的统计及只读明细入口。 */
import { useQuery } from "@tanstack/react-query";
import { Collapse, Drawer, Popover } from "antd";
import { Info } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, MouseEventHandler, ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { getDashboardFailures, getPublicationFailures } from "../../api/effectiveness";
import type { EffectivenessSnapshot, ReviewDashboardSnapshot, ReviewQuality } from "../../api/effectiveness";
import { ListTable } from "../../ui/ListTable";
import { QueryState } from "../../ui/QueryState";

import { DashboardTrend, dashboardPercent } from "./DashboardPlots";
import { FeedbackSummary } from "./FeedbackSummary";
import { DiagnosisDetails, QualityDetails } from "./OverviewDetails";

const metrics = [
  { key: "completion", label: "评审完成率", basis: "覆盖完整的评审 / 已结束的完成、部分完成和失败任务" },
  { key: "publication", label: "评论发布率", basis: "成功发送的 GitLab 行内评论 / 生成记录" },
  { key: "helpful", label: "有效认可率", basis: "已采纳 /（已采纳 + 误报）" },
  { key: "feedback", label: "反馈处理率", basis: "已反馈的发现 / 有效发现" },
  { key: "coverage", label: "文件评审覆盖率", basis: "已评审及复用的文件 / 已知应审文件，豁免单列" },
] as const;
const pieColors = ["#3081f7", "#12bfc4", "#ee9750", "#804bd1", "#5eb834", "#56779e", "#bf615a", "#477a4a"];
const timingLabels = { queue: "首次排队", execution: "评审执行", elapsed: "端到端" };

function Panel({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return <section className="dashboard-panel" aria-labelledby={id}>
    <header><h3 id={id}>{title}</h3></header>
    <div className="dashboard-panel-body">{children}</div>
  </section>;
}

const publicationLabels: Record<string, string> = {
  sent: "已发送", pending: "待发送", sending: "发送中", failed: "发布失败", skipped: "已跳过", unlinked: "无关联发布记录",
};

function Kpis({ dashboard, failedHref, onOpen }: { dashboard: ReviewDashboardSnapshot;
  failedHref: string; onOpen: MouseEventHandler<HTMLAnchorElement> }) {
  const [publicationOpen, setPublicationOpen] = useState(false);
  return <dl className="dashboard-kpis" aria-label="项目核心指标">{metrics.map(({ key, label, basis }) => {
    const ratio = dashboard.current[key];
    const prior = dashboard.previous[key];
    const delta = ratio.denominator && prior.denominator
      ? Number((100 * (ratio.numerator / ratio.denominator - prior.numerator / prior.denominator)).toFixed(1)) : null;
    return <div key={key}><dt className="dashboard-kpi-label"><span>{label}</span><Info size={13} className="dashboard-kpi-info-icon" aria-hidden="true" /></dt><dd><Popover trigger={key === "publication" ? "click" : ["hover", "focus", "click"]}
      {...(key === "publication" ? { open: publicationOpen, onOpenChange: setPublicationOpen,
        getPopupContainer: (trigger: HTMLElement) => trigger.parentElement ?? document.body } : {})}
      content={<div className="dashboard-trend-tip"><strong>{basis}</strong>
        <span>本期 {ratio.numerator} / {ratio.denominator}</span><span>上期 {prior.numerator} / {prior.denominator}</span>
        {key === "publication" && (dashboard.publication_counts ? <dl className="dashboard-publication-counts">
          {[...new Set([...Object.keys(publicationLabels), ...Object.keys(dashboard.publication_counts)])].map((status) => {
            const count = dashboard.publication_counts?.[status] ?? 0;
            return <div key={status}><dt>{publicationLabels[status] ?? status}</dt><dd>{status === "failed" && count > 0
              ? <Link to={failedHref} preventScrollReset aria-label={`查看 ${count} 条发布失败评论`} onClick={(event) => {
                onOpen(event); setPublicationOpen(false);
              }}>{count} 条 ›</Link> : `${count} 条`}</dd></div>;
          })}</dl> : <span>当前服务未提供发布分项</span>)}</div>}>
      <button type="button" data-metric={key} aria-expanded={key === "publication" ? publicationOpen : undefined}
        className="dashboard-kpi-value" aria-label={`${label} ${dashboardPercent(ratio)}，查看统计口径`}>{dashboardPercent(ratio)}</button>
    </Popover></dd>
      {delta !== null && <dd className={`dashboard-delta${delta > 0 ? " dashboard-delta-up" : delta < 0 ? " dashboard-delta-down" : ""}`}>
        {delta ? `较上期 ${delta > 0 ? "↑" : "↓"} ${Math.abs(delta).toFixed(1)} 个百分点` : "与上期持平"}
      </dd>}
    </div>;
  })}</dl>;
}

function Pie({ items, empty, onOpen }: { items: Array<{ label: string; count: number; href: string }>; empty: string; onOpen: MouseEventHandler<HTMLAnchorElement> }) {
  if (!items.length) return <p className="dashboard-empty">{empty}</p>;
  const total = items.reduce((sum, item) => sum + item.count, 0);
  let start = 0;
  const segments = items.map((item, index) => {
    const from = start;
    start += item.count / total * 100;
    const color = pieColors[index % pieColors.length];
    return { ...item, color, stop: `${color} ${from}% ${start}%` };
  });
  return <div className="dashboard-pie-layout">
    <ul className="dashboard-pie-legend">{segments.map(({ label, count, href, color }) => <li key={href}>
      <Link to={href} onClick={onOpen} preventScrollReset aria-label={`${label} ${count} 条，查看明细`}><i aria-hidden="true" style={{ background: color }} /><span>{label}</span><span>{count}</span></Link>
    </li>)}</ul>
    <div className="dashboard-pie" aria-hidden="true" style={{ background: `conic-gradient(${segments.map((segment) => segment.stop).join(",")})` }} />
  </div>;
}

function Coverage({ dashboard }: { dashboard: ReviewDashboardSnapshot }) {
  const { covered, pending, waived, unknown_jobs: unknown } = dashboard.coverage;
  const ratio = dashboard.current.coverage;
  const total = covered + pending + waived;
  return <>
    <p className="dashboard-coverage"><strong>{dashboardPercent(ratio)}</strong>{ratio.denominator > 0 && <span>{covered} / {ratio.denominator} 个应审文件</span>}</p>
    {total > 0 && <dl className="dashboard-measures">{[
      { label: "已覆盖", count: covered, color: "#5eb834" },
      { label: "待补审", count: pending, color: "#ee9750" },
      { label: "已豁免", count: waived, color: "#a6b1c2" },
    ].map(({ label, count, color }) => <div key={label}><dt>{label}</dt>
      <dd className="dashboard-meter" aria-hidden="true"><span style={{ width: `${count / total * 100}%`, background: color }} /></dd><dd>{count}</dd>
    </div>)}</dl>}
    {unknown > 0 && <p className="dashboard-chart-note">{unknown} 个任务缺少可核对的文件覆盖记录。</p>}
    {!total && !unknown && <p className="dashboard-chart-note">所选范围暂无文件覆盖数据</p>}
  </>;
}

function duration(seconds: number | null) {
  if (seconds === null) return "—";
  if (seconds < 60) return `${Number(seconds.toFixed(1))} 秒`;
  if (seconds < 3600) return `${Number((seconds / 60).toFixed(1))} 分`;
  return `${Number((seconds / 3600).toFixed(1))} 小时`;
}

function Timings({ rows }: { rows: ReviewDashboardSnapshot["timings"] }) {
  const max = Math.max(1, ...rows.map((row) => row.p90 ?? 0));
  return <table className="dashboard-duration"><thead><tr><th scope="col">阶段</th><th aria-label="时长对比" /><th scope="col">P50</th><th scope="col">P90</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.key}><th scope="row"><Popover trigger={["hover", "focus", "click"]}
      content={`${row.samples} 个有效样本`}><button type="button" aria-label={`${timingLabels[row.key]}，${row.samples} 个有效样本`}>{timingLabels[row.key]}</button></Popover></th>
      <td><div className="dashboard-meter" aria-hidden="true" style={{ "--p50": `${(row.p50 ?? 0) / max * 100}%`, "--p90": `${(row.p90 ?? 0) / max * 100}%` } as CSSProperties}><span /><span /></div></td>
      <td>{duration(row.p50)}</td><td>{duration(row.p90)}</td></tr>)}</tbody>
  </table>;
}

/** 首页优先展示反馈；失败任务和发现样本复用页面筛选并冻结来源窗口。 */
export function ReviewDashboard({ data, dashboard, quality, days, repositoryId, onOpenSamples, token }: {
  /** 同次读取的项目聚合。 */ data: EffectivenessSnapshot;
  /** 图表附加聚合。 */ dashboard: ReviewDashboardSnapshot;
  /** 发现集合及窗口。 */ quality: ReviewQuality;
  /** 当前统计天数。 */ days: number;
  /** 当前项目编号，空字符串表示全平台项目。 */ repositoryId: string;
  /** 打开样本时保存焦点入口。 */ onOpenSamples: MouseEventHandler<HTMLAnchorElement>;
  /** 内存会话。 */ token: string;
}) {
  const [params, setParams] = useSearchParams();
  const runtimeTitle = useId();
  const failureTrigger = useRef<HTMLElement>(null);
  const failureOpen = params.get("failure_open") === "1";
  const isPublication = params.get("failure_kind") === "publication";
  useEffect(() => {
    const trigger = failureTrigger.current;
    if (failureOpen || !trigger) return;
    const frame = requestAnimationFrame(() => {
      trigger.focus({ preventScroll: true });
      failureTrigger.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [failureOpen]);
  const reason = params.get("failure_reason");
  const page = Math.max(1, Math.min(10_000, Math.trunc(Number(params.get("failure_page")) || 1)));
  const failureQuery = new URLSearchParams({ since: params.get("failure_since") ?? quality.since,
    until: params.get("failure_until") ?? quality.until, page: String(page) });
  if (repositoryId) failureQuery.set("repository_id", repositoryId);
  if (reason && !isPublication) failureQuery.set("reason", reason);
  const failureDetails = useQuery({ queryKey: ["review-effectiveness", "failures", failureQuery.toString()], enabled: failureOpen && !isPublication,
    queryFn: ({ signal }) => getDashboardFailures(token, failureQuery, signal) });
  const comments = useQuery({ queryKey: ["review-effectiveness", "publication-failures", failureQuery.toString()], enabled: failureOpen && isPublication,
    queryFn: ({ signal }) => getPublicationFailures(token, failureQuery, signal) });
  const details = isPublication ? comments : failureDetails;
  const pagination = { current: page, pageSize: 10, total: details.data?.total, showSizeChanger: false,
    onChange: (value: number) => { const next = new URLSearchParams(params); next.set("failure_page", String(value)); setParams(next, { preventScrollReset: true }); } };
  const failureCount = dashboard.failures.reduce((sum, item) => sum + item.count, 0);
  const view = params.get("panel") === "efficiency" ? "efficiency" : "quality";
  function selectView(value: string) {
    const next = new URLSearchParams(params);
    if (value === "quality") next.delete("panel");
    else next.set("panel", value);
    setParams(next, { replace: true, preventScrollReset: true });
  }

  function failureHref(key?: string, publication = false) {
    const next = new URLSearchParams(params);
    for (const name of [...next.keys()]) if (name.startsWith("failure_") || name.startsWith("sample_")) next.delete(name);
    next.set("failure_open", "1");
    if (publication) next.set("failure_kind", "publication");
    next.set("failure_since", quality.since);
    next.set("failure_until", quality.until);
    if (key) next.set("failure_reason", key);
    return `?${next}`;
  }
  const openFailure: MouseEventHandler<HTMLAnchorElement> = (event) => {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) failureTrigger.current =
      event.currentTarget.closest(".dashboard-publication-counts") ? document.querySelector('[data-metric="publication"]') : event.currentTarget;
  };
  function closeFailure() {
    const next = new URLSearchParams(params);
    for (const key of [...next.keys()]) if (key.startsWith("failure_")) next.delete(key);
    setParams(next, { replace: true, preventScrollReset: true });
  }
  return <section className="overview-analytics review-dashboard" aria-label="项目数据">
    {failureCount > 0 && <Link className="dashboard-panel dashboard-failure-link" to={failureHref()} onClick={openFailure} preventScrollReset>
      <strong>{failureCount.toLocaleString()} 个评审任务失败</strong><span>查看异常任务 ›</span>
    </Link>}
    <Kpis dashboard={dashboard} failedHref={failureHref(undefined, true)} onOpen={openFailure} />
    <div className="dashboard-view-bar dashboard-view-tabs" role="tablist" aria-label="总览分析维度">
      <button
        type="button"
        role="tab"
        aria-selected={view === "quality"}
        className={`dashboard-view-tab${view === "quality" ? " is-active" : ""}`}
        onClick={() => selectView("quality")}
      >质量与反馈</button>
      <button
        type="button"
        role="tab"
        aria-selected={view === "efficiency"}
        className={`dashboard-view-tab${view === "efficiency" ? " is-active" : ""}`}
        onClick={() => selectView("efficiency")}
      >效率与覆盖</button>
    </div>
    {view === "quality" ? <>
      <FeedbackSummary quality={quality} days={days} onOpenSamples={onOpenSamples}
        trend={<QualityDetails title="反馈趋势" data={data} days={days} repositoryId={repositoryId} hideSummary />} />
      <Collapse items={[
        { key: "diagnostics", label: "问题诊断", children: <DiagnosisDetails kind="severity" data={data} repositoryId={repositoryId} /> },
      ]} />
    </> : <section className="overview-analytics" aria-labelledby={runtimeTitle}>
      <h2 id={runtimeTitle} className="dashboard-section-title">评审运行情况</h2>
      <Panel title="评审趋势"><DashboardTrend trend={dashboard.trend} days={days} /></Panel>
      <div className="dashboard-pair">
        <Panel title="文件评审覆盖"><Coverage dashboard={dashboard} /></Panel>
        <Panel title="处理时长"><Timings rows={dashboard.timings} /></Panel>
      </div>
      {failureCount > 0 && <Panel title="评审失败原因">
        <Pie items={dashboard.failures.map((item) => ({ ...item, href: failureHref(item.key) }))} empty="所选范围暂无失败评审" onOpen={openFailure} />
      </Panel>}
    </section>}
    <Drawer open={failureOpen} onClose={closeFailure} destroyOnHidden size={680} focusable={{ focusTriggerAfterClose: false }}
      title={isPublication ? "评论发布失败" : dashboard.failures.find((item) => item.key === reason)?.label ?? "失败评审任务"}>
      <QueryState loading={details.isLoading} error={details.error} onRetry={() => void details.refetch()} />
      {isPublication && comments.data && <><p role="status">共 {comments.data.total} 条发布失败评论</p>
        <ListTable rowKey="id" dataSource={comments.data.items} scroll={{ x: 400 }} pagination={pagination}
          columns={[
            { title: "任务", dataIndex: "job_id", render: (id: number) => <Link to={`/jobs/${id}#job-result`}>#{id}</Link> },
            { title: "尝试", dataIndex: "attempt_number" },
            { title: "评论序号", dataIndex: "comment_index", render: (index: number) => index + 1 },
            { title: "生成时间（UTC）", dataIndex: "created_at" },
          ]} /></>}
      {!isPublication && failureDetails.data && <><p role="status">共 {failureDetails.data.total} 个失败任务</p>
        <ListTable rowKey="id" dataSource={failureDetails.data.items} scroll={{ x: 460 }} locale={{ emptyText: "当前条件没有失败任务" }}
          pagination={pagination}
          columns={[
            { title: "任务", dataIndex: "id", render: (id: number) => <Link to={`/jobs/${id}`}>#{id}</Link> },
            { title: "项目", dataIndex: "repository_name" }, { title: "原因", dataIndex: "label" },
            { title: "结束时间（UTC）", dataIndex: "finished_at" },
          ]} /></>}
    </Drawer>
  </section>;
}
