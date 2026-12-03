/** @description 评审运行趋势的双轴图，显示同一统计范围内的任务、发现和 Token。 */
import { Popover } from "antd";
import type { CSSProperties, ReactNode } from "react";

import type { DashboardRatio, ReviewDashboardSnapshot } from "../../api/effectiveness";

/** 比例统一保留一位小数，分母为空时使用缺失符号。 */
export function dashboardPercent(ratio: DashboardRatio) {
  return ratio.denominator ? `${(100 * ratio.numerator / ratio.denominator).toFixed(1)}%` : "—";
}

const trendSeries = [
  { label: "入队任务", color: "#3081f7" }, { label: "完成评审", color: "#804bd1" },
  { label: "有效发现", color: "#5eb834" }, { label: "Token 消耗（右轴，百万）", color: "#d97928", line: true },
];

function countScale(max: number) {
  const step = Math.max(1, max / 5);
  const magnitude = 10 ** Math.floor(Math.log10(step));
  const multiple = [1, 2, 2.5, 5, 10].find((value) => value * magnitude >= step) ?? 10;
  return multiple * magnitude * 5;
}

function Legend({ items }: { items: Array<{ label: string; color: string; line?: boolean }> }) {
  return <ul className="dashboard-legend" aria-label="图例">{items.map(({ label, color, line }) =>
    <li key={label}><i aria-hidden="true" className={line ? "dashboard-legend-line" : undefined} style={{ "--series-color": color } as CSSProperties} />{label}</li>)}</ul>;
}

function Plot({ label, left, right, count, columnWidth, children }: {
  label: string; left: number; right: number; count: number; columnWidth: number; children: ReactNode;
}) {
  const ticks = Array.from({ length: 6 }, (_, index) => 5 - index);
  return <div className="dashboard-plot-scroll" role="region" aria-label={label} tabIndex={0}>
    <div className="dashboard-plot dashboard-plot-dual"
      style={{ "--columns": count, "--plot-width": `${count * columnWidth}px` } as CSSProperties}>
      <div className="dashboard-axis" aria-hidden="true">{ticks.map((tick) => <span key={tick} style={{ top: `${100 - tick * 20}%` }}>{left * tick / 5}</span>)}</div>
      <div className="dashboard-grid">{children}</div>
      <div className="dashboard-axis dashboard-axis-right" aria-hidden="true">{ticks.map((tick) =>
        <span key={tick} style={{ top: `${100 - tick * 20}%` }}>{Number((right * tick / 5).toPrecision(3)).toString()}</span>)}</div>
    </div>
  </div>;
}

function trendBuckets(trend: ReviewDashboardSnapshot["trend"], days: number) {
  const size = days === 90 ? 7 : 1;
  return Array.from({ length: Math.ceil(trend.length / size) }, (_, index) => {
    const points = trend.slice(index * size, (index + 1) * size);
    const sum = points.reduce((total, point) => ({
      queued: total.queued + point.queued, completed: total.completed + point.completed,
      findings: total.findings + point.findings, tokens: total.tokens + point.tokens,
      unknown_runs: total.unknown_runs + point.unknown_runs,
    }), { queued: 0, completed: 0, findings: 0, tokens: 0, unknown_runs: 0 });
    return { ...sum, start: points[0].day, end: points[points.length - 1].day };
  });
}

/** 入队、覆盖完成与发现共用左轴，Token 使用独立右轴；缺失用量断开折线。 */
export function DashboardTrend({ trend, days }: {
  /** 同 UTC 窗口内的逐日计数。 */ trend: ReviewDashboardSnapshot["trend"];
  /** 九十天以七天一桶聚合，末桶保持实际跨度。 */ days: number;
}) {
  const rows = trendBuckets(trend, days);
  const left = countScale(rows.reduce((max, row) => Math.max(max, row.queued, row.completed, row.findings), 0));
  const right = countScale(rows.reduce((max, row) => Math.max(max, row.tokens), 250_000));
  function point(index: number, value: number, max: number) {
    return [(index + .5) / rows.length * 1000, 100 - value / max * 100] as const;
  }
  if (!rows.some((row) => row.queued || row.completed || row.findings || row.tokens || row.unknown_runs))
    return <p className="dashboard-empty">所选范围暂无评审活动</p>;
  const unknown = rows.reduce((sum, row) => sum + row.unknown_runs, 0);
  return <>
    <Legend items={trendSeries} />
    <Plot label="评审趋势双轴图" left={left} right={right / 1_000_000} count={rows.length} columnWidth={days === 30 ? 36 : 56}>
      <svg className="dashboard-lines" aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none">
        <polyline points={rows.map((row, index) => point(index, row.findings, left).join(",")).join(" ")} stroke={trendSeries[2].color} />
        {rows.map((row, index) => {
          const next = rows[index + 1];
          if (!next || row.unknown_runs || next.unknown_runs) return null;
          return <polyline key={row.start} stroke={trendSeries[3].color} strokeDasharray="4 3"
            points={`${point(index, row.tokens, right).join(",")} ${point(index + 1, next.tokens, right).join(",")}`} />;
        })}
      </svg>
      {rows.map((row, index) => {
        const range = row.start === row.end ? row.start : `${row.start} 至 ${row.end}`;
        const tokens = row.tokens.toLocaleString("zh-CN");
        const isolatedToken = row.tokens > 0 && !row.unknown_runs &&
          (rows[index - 1]?.unknown_runs ?? 1) && (rows[index + 1]?.unknown_runs ?? 1);
        return <div className="dashboard-column" key={row.start}>
          <div className="dashboard-bars" aria-hidden="true">{[row.queued, row.completed].map((value, series) =>
            <span key={series} style={{ height: `${value / left * 100}%`, background: trendSeries[series].color }} />)}</div>
          {Boolean(isolatedToken) && <i aria-hidden="true" className="dashboard-token-point" style={{ bottom: `${row.tokens / right * 100}%` }} />}
          <Popover trigger={["hover", "focus", "click"]} content={<div className="dashboard-trend-tip"><strong>{range} · UTC</strong>
            <span>入队任务 {row.queued}</span><span>完成评审 {row.completed}</span><span>有效发现 {row.findings}</span>
            <span>{row.unknown_runs ? `已记录 Token ${tokens} · ${row.unknown_runs} 次用量缺失` : `Token 消耗 ${tokens}`}</span>
          </div>}><button className="dashboard-day" type="button" aria-label={`${range}，入队 ${row.queued}，完成 ${row.completed}，有效发现 ${row.findings}，已记录 Token ${tokens}${row.unknown_runs ? `，${row.unknown_runs} 次用量缺失` : ""}`} /></Popover>
          {(days !== 30 || index % 3 === 0) && <span className="dashboard-axis-name">{row.start.slice(5)}</span>}
        </div>;
      })}
    </Plot>
    {unknown > 0 && <p className="dashboard-chart-note">{unknown} 次执行缺少 Token 用量记录，对应区间的用量线断开。</p>}
  </>;
}
