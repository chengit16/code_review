/** @description 全平台运行摘要是业务图表的辅助入口；不同异常类型不相加为唯一待办。 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import type { Overview } from "../../api/overview";

/** 所有运行入口保持原有精确范围，与项目及时间筛选明确分离。 */
export function RuntimeSummary({ data, workerStatus }: {
  /** 全平台运行快照，尚无结果时不补零。 */ data?: Overview;
  /** 健康状态独立读取，不因运行数据失败消失。 */ workerStatus: ReactNode;
}) {
  const rows = data ? [
    { label: "评审执行异常", count: data.summary.attention, path: "/jobs?view=attention" },
    { label: "飞书通知失败", count: data.summary.notification_failed, path: "/jobs?view=notification_failed" },
    { label: "合并事件需要恢复", count: data.todo.events_attention, path: "/events?status=needs_attention&actionable_only=true" },
  ].filter((row) => row.count > 0) : [];
  return <section className="overview-runtime" aria-label="全平台运行摘要">
    <div className="overview-runtime-head">{workerStatus}</div>
    {data && <div className="overview-runtime-links">
      <Link className="overview-runtime-activity" to="/jobs?view=active" aria-label={data.activity ? `查看活动任务 ${data.activity.total} 个，排队 ${data.activity.queued}，运行中 ${data.activity.running}` : undefined}>{data.activity ? <>排队 <strong>{data.activity.queued}</strong><span aria-hidden="true">·</span>运行中 <strong>{data.activity.running}</strong></> : "活动任务汇总暂不可用"}</Link>
      {rows.length > 0 && <div className="overview-runtime-alerts">
        {rows.map((row) => <Link className="overview-alert-chip" key={row.path} to={row.path} aria-label={`查看${row.label} ${row.count}`}>{row.label} <strong>{row.count}</strong> ›</Link>)}
      </div>}
    </div>}
  </section>;
}
