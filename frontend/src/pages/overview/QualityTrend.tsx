/** @description 反馈价值数量趋势与同源数据表；按来源日分组，不冒充反馈事件历史。 */
import { Button, Tooltip } from "antd";
import { useId, useState } from "react";

import type { ReviewQuality } from "../../api/effectiveness";

import { feedbackSeries, qualityBuckets } from "./qualityView";

/** 四类反馈共用零基线；整日区域支持悬停、键盘和触控读取，表格保留精确对照。 */
export function QualityTrend({ quality, days, compact = false }: {
  /** 与摘要及下钻共用的有效发现集合。 */ quality: ReviewQuality;
  /** UTC 窗口天数。 */ days: number;
  /** 首页反馈卡与分布并排时使用紧凑折线。 */ compact?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [activeDay, setActiveDay] = useState<string | null>(null);
  const tableId = useId();
  const rows = qualityBuckets(quality.trend, days);
  const peak = Math.max(1, ...rows.flatMap((row) => feedbackSeries.map((series) => row[series.key])));
  const tickCount = compact ? Math.min(4, Math.max(2, peak)) : 4;
  const step = Math.max(1, Math.ceil(peak / tickCount));
  const max = step * tickCount;
  const ticks = Array.from({ length: tickCount + 1 }, (_, index) => index);
  const tableToggle = <Button type={compact ? "link" : "default"} aria-expanded={expanded} aria-controls={tableId}
    onClick={() => setExpanded(!expanded)}>{expanded ? "收起反馈数据" : "查看反馈数据"}</Button>;
  const lines = feedbackSeries.flatMap((series) => {
    if (!compact || !rows.some((row) => row[series.key] > 0)) return [];
    const points = rows.map((row, index) => ({
      x: (index + 0.5) / rows.length * 100,
      y: 100 - row[series.key] / max * 100,
    }));
    const edges = [
      ...points.map(({ x, y }) => `${x}% ${Math.max(0, y - 0.6)}%`),
      ...points.slice().reverse().map(({ x, y }) => `${x}% ${Math.min(100, y + 0.6)}%`),
    ];
    return [{ key: series.key, clipPath: `polygon(${edges.join(",")})` }];
  });
  return <div className="quality-trend">
    <div className="quality-trend-heading"><span>{days === 90 ? "每 7 天" : "每日"} · UTC</span>{compact && tableToggle}</div>
    {compact && lines.length > 0 && <div className="quality-legend" aria-label="反馈趋势图例">
      {lines.map(({ key }) => <span key={key}><i aria-hidden="true" className={`quality-color-${key}`} />{feedbackSeries.find((series) => series.key === key)?.label}</span>)}
    </div>}
    {quality.summary.total === 0 && <p className="overview-empty">本期暂无有效发现样本</p>}
    <div className="quality-chart-viewport" role="region" aria-label="反馈趋势图，可横向滚动" tabIndex={0}
      onScroll={() => setActiveDay(null)} onKeyDown={(event) => { if (event.key === "Escape") setActiveDay(null); }}>
      <div className="overview-quant-chart quality-chart" style={{ minWidth: `${rows.length * (compact ? 27 : 32) + 34}px` }} role="group" aria-label={`四类反馈按日期${compact ? "统计" : "并排"}：有效发现 ${quality.summary.total} 条，已采纳 ${quality.summary.helpful}，误报 ${quality.summary.false_positive}，暂不处理 ${quality.summary.ignored}，未评价 ${quality.summary.unmarked}；纵轴 0 至 ${max} 条，精确数量可展开数据表`}>
        <div className="overview-chart-axis" aria-hidden="true">{ticks.map((tick) => <span key={tick} style={{ top: `${tick / tickCount * 100}%` }}>{(tickCount - tick) * step}</span>)}</div>
        <div className="overview-chart-plot">
          {ticks.map((tick) => <div className="overview-gridline" aria-hidden="true" key={tick} style={{ top: `${tick / tickCount * 100}%` }} />)}
          {lines.map(({ key, clipPath }) => <div key={key} className={`quality-trend-line quality-color-${key}`} aria-hidden="true" style={{ clipPath }} />)}
          <div className="overview-chart-columns quality-feedback-columns">{rows.map((row, index) => <div className="overview-chart-column quality-day-column" key={row.start}>
            {!compact && <div className="quality-bar-group" aria-hidden="true">{feedbackSeries.map((series) => <span key={series.key} className={`quality-color-${series.key}`} style={{ height: `${row[series.key] / max * 100}%` }} />)}</div>}
            {(rows.length <= 7 || index === 0 || index === rows.length - 1 || (index % Math.ceil(rows.length / 5) === 0 && index < rows.length - 2)) && <small aria-hidden="true">{row.start.slice(5)}</small>}
            {/* 整个日期带命中，零值和图中留白也能读取；单一活动日期避免多份提示叠加。
                提示由组件库 Portal 渲染，避免横向滚动容器裁切；滚动时关闭旧位置。
                点击只负责打开，避免触屏合成的悬停、聚焦先打开后又被点击切换关闭。 */}
            <Tooltip color="white" placement="top" trigger={["hover", "focus"]} mouseEnterDelay={0} mouseLeaveDelay={0.05}
              motion={{ motionName: "" }}
              open={activeDay === row.start} destroyOnHidden
              onOpenChange={(open) => setActiveDay((current) => open ? row.start : current === row.start ? null : current)}
              title={<div className="quality-tooltip-content">
                <strong>{row.start === row.end ? row.start : `${row.start} 至 ${row.end}`}（UTC）</strong>
                <p className="quality-tooltip-basis">{row.total > 0 ? `占${days === 90 ? "本区间" : "当天"}总发现（含未评价）` : `${days === 90 ? "本区间" : "当天"}暂无发现，占比不适用`}</p>
                <dl>{feedbackSeries.map((series) => <div key={series.key}><dt><i className={`quality-color-${series.key}`} />{series.label}</dt><dd>{row[series.key]} 条<span className="quality-tooltip-share">（{row.total > 0 ? `${(row[series.key] / row.total * 100).toFixed(1)}%` : "—"}）</span></dd></div>)}<div className="quality-tooltip-total"><dt>总发现</dt><dd>{row.total} 条</dd></div></dl>
              </div>}>
              <Button type="text" className="quality-day-hit" aria-label={`查看 ${row.start === row.end ? row.start : `${row.start} 至 ${row.end}`} 反馈数据`}
                onClick={() => setActiveDay(row.start)}
                onFocus={() => setActiveDay(row.start)} onBlur={() => setActiveDay((current) => current === row.start ? null : current)} />
            </Tooltip>
          </div>)}</div>
        </div>
      </div>
    </div>
    {!compact && tableToggle}
    <div id={tableId} hidden={!expanded} className="overview-trend-table"><table aria-label="反馈价值数据（UTC）"><thead><tr><th scope="col">{days === 90 ? "起止日期（UTC）" : "日期（UTC）"}</th>{feedbackSeries.map((series) => <th scope="col" key={series.key}>{series.label}</th>)}<th scope="col">总发现</th></tr></thead><tbody>{rows.map((row) => <tr key={row.start}><td>{row.start === row.end ? row.start : `${row.start} 至 ${row.end}`}</td>{feedbackSeries.map((series) => <td key={series.key}>{row[series.key]}</td>)}<td>{row.total}</td></tr>)}</tbody></table></div>
  </div>;
}
