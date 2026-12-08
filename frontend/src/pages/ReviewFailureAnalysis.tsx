/** @description 展示持久化分层故障证据；不读取工件、不推断根因或触发重试。 */
import type { FailureAnalysis } from "../api/reviewDiagnostics";

/** 展示当前尝试的安全证据；旧结果缺少诊断时明确说明不做猜测。 */
export function ReviewFailureAnalysis({ analysis, importedAt }: {
  /** 服务端白名单投影；空值代表历史没有保存该能力。 */
  analysis: FailureAnalysis | null | undefined;
  /** 历史诊断的独立导入时间，不代表重新评审。 */ importedAt?: string | null;
}) {
  if (!analysis) return <section className="section"><h2>分层失败诊断</h2><p className="coverage-note">该历史任务未记录分层失败诊断，下方仅保留文件级错误摘要。</p></section>;
  return <section className="section execution-panel" aria-label="分层失败诊断">
    <h2>分层失败诊断</h2>{importedAt && <p className="coverage-note">历史诊断导入于 {importedAt}（仅补充诊断证据，未重跑模型）。</p>}<p>{analysis.summary}</p>
    <p className="coverage-note">请求报告：{({ available: "可用", missing: "缺失", unsupported: "版本不兼容", malformed: "结构损坏", limited: "超限或截断" })[analysis.report_state]} · 失败分组数：{analysis.failed_group_count ?? "未知"}</p>
    <ul>{analysis.signals.map((signal) => <li key={signal.code}>{signal.message} · {signal.count} 次 / 项</li>)}</ul>
    {analysis.groups.map((group) => <details key={group.group_id}><summary>{group.group_id} · {group.failed_count} 个文件未完成</summary><ul>{group.paths.map((path) => <li className="mono file-path" key={path}>{path}</li>)}</ul></details>)}
    <details><summary>失败请求证据 · {analysis.requests.length} 条</summary>
      {analysis.requests.map((request, index) => <article className="attempt-evidence" key={index}>
        <h3>{request.group_id ?? "分组关联未知"} · {({ plan_task: "计划阶段", main_task: "主审核阶段", unknown: "阶段未知" })[request.task_type]}</h3>
        {request.logical_request_id && <p className="mono file-path">逻辑请求 {request.logical_request_id}</p>}
        <p>请求序号 {request.request_no ?? "未知"} · {request.attempts} 次尝试 · HTTP {request.http_statuses.join(" / ") || "未知"}</p>
        <p>错误类别 {request.error_classes.join(" / ") || "未知"} · 阶段标签 {request.failure_phases.join(" / ") || "未知"}</p>
        <p>响应头计时（毫秒）：{request.duration_to_headers_ms.join(" / ") || "未知"}</p>
        <p>重试间隔（毫秒）：{request.observed_backoff_ms.join(" / ") || "未知"}</p>
      </article>)}
    </details>
    {analysis.notes.map((note) => <p className="coverage-note" key={note}>{note}</p>)}
  </section>;
}
