/** @description 有效结论与初审分开展示；反馈按主身份发送，不将聚合序号交给旧入口。 */
import { Button } from "antd";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { setFindingFeedback } from "../api/reviewConclusions";
import type { ReviewJobDetail } from "../api/types";
import { Status } from "../ui/Status";

import type { FindingFeedbackChoice } from "./FindingActions";
import { FindingsPanel } from "./FindingsPanel";
import { FindingDescription } from "./FindingDescription";

/** 已验证有效结论的来源和覆盖；旧初审作为不可覆盖的独立证据保留。 */
export function EffectiveReview({ token, job, canEdit, canFeedback = canEdit, initialIssueState = "all", highlightedFinding, onFeedbackSuccess }: {
  /** 兼容直达时的初始处理视图，open 表示未反馈的发现。 */ initialIssueState?: "all" | "open";
  /** 从其他列表进入时定位到对应的当前有效发现。 */ highlightedFinding?: string;
  /** 内存凭据。 */ token: string;
  /** 包含服务端已校验结论、稳定反馈及问题映射。 */ job: ReviewJobDetail;
  /** 仅控制管理员操作显示，服务端继续核验版本和角色。 */ canEdit: boolean;
  /** 控制发现反馈按钮显示；默认跟随 canEdit。 */ canFeedback?: boolean;
  /** 反馈提交成功后通知父级检查门禁是否由阻断变为放行。 */ onFeedbackSuccess?: (previousDecision: string | undefined) => Promise<void> | void;
}) {
  const client = useQueryClient();
  const document = job.effective_document;
  const feedback = useMutation({
    mutationFn: ({ findingId, sourceAttempt, revision, verdict, reason }: { findingId: string; sourceAttempt: number; revision: number; verdict: FindingFeedbackChoice | null; reason?: string; previousDecision?: string }) =>
      setFindingFeedback(token, job.id, findingId, { source_attempt: sourceAttempt, revision }, verdict, reason),
    onSuccess: async (_data, variables) => {
      await Promise.all(["jobs", "job-neighbors", "job", "review-feedback-summary", "review-issues", "review-issue", "review-effectiveness", "overview", "review-findings", "review-finding"].map((key) => client.invalidateQueries({ queryKey: [key] })));
      await onFeedbackSuccess?.(variables.previousDecision);
    },
  });
  if (!document) return null;
  const coverage = document.version.coverage;
  const comments = document.findings.map((item) => ({ ...item, start_line: item.start_line ?? undefined, end_line: item.end_line ?? undefined, severity: item.severity ?? undefined, category: item.category ?? undefined }));
  const marks: ReviewJobDetail["feedback"] = {};
  const reasons: Record<number, string> = {};
  const issueIds: Record<number, number> = {};
  const issueStatuses: ReviewJobDetail["issue_statuses"] = {};
  document.findings.forEach((item, index) => {
    const verdict = (item.origin.kind === "attempt" ? job.feedback[item.origin.comment_index] : undefined) ?? job.finding_feedback?.[item.finding_id];
    const reason = (item.origin.kind === "attempt" ? job.feedback_reasons?.[item.origin.comment_index] : undefined) ?? job.finding_feedback_reasons?.[item.finding_id];
    const issue = job.resolved_finding_issues?.[item.finding_id] ?? job.finding_issues?.[item.finding_id];
    if (verdict) marks[index] = verdict;
    if (reason) reasons[index] = reason;
    if (issue) { issueIds[index] = issue.id; issueStatuses[index] = issue.status; }
  });
  return <section aria-label="当前有效评审结论">
    <div className="section"><h2>当前有效结论 · 版本 {document.version.revision}</h2><p>源尝试 {document.version.source_attempt} · <Status value={document.version.terminal_state} /> · 初审记录保持不变</p>{coverage && <p>完成 / 复用 {coverage.completed + coverage.reused}/{coverage.selected} · 失败 {coverage.failed} · 豁免 {coverage.waived}</p>}<p>GitLab 补审发现发布尚未支持，当前入口不重发初审发现。飞书补充通知独立于初审通知。</p></div>
    {feedback.error && <p className="form-error" role="alert">{feedback.error.message}。版本可能已变化，请刷新后核对，未自动重试。<span>保留目标 {feedback.variables?.findingId} · 版本 {feedback.variables?.sourceAttempt}/{feedback.variables?.revision} · 反馈 {feedback.variables?.verdict ?? "撤销"}。</span><Button onClick={async () => { await client.invalidateQueries({ queryKey: ["job", String(job.id)] }); feedback.reset(); }}>刷新并重新核对</Button></p>}
    <FindingsPanel initialIssueState={initialIssueState} highlightedFinding={highlightedFinding} key={`${document.version.source_attempt}-${document.version.revision}`} comments={comments} findingIds={document.findings.map((item) => item.finding_id)} findingSources={document.findings.map((item) => item.origin.kind === "recovery" ? `补审 #${item.origin.recovery_id} · 原始发现 ${item.origin.comment_index + 1}` : `初审第 ${item.origin.source_attempt} 次 · 原始发现 ${item.origin.comment_index + 1}`)} feedback={marks} feedbackReasons={reasons} issueIds={issueIds} issueStatuses={issueStatuses} status={document.version.terminal_state} coverageWaived={Boolean(coverage?.waived)} pending={feedback.isPending || Boolean(feedback.error)} canEdit={canEdit} canFeedback={canFeedback} repositoryId={job.repository_id} commitUrl={job.commit_url} commitSha={job.commit_sha} onFeedback={(index, verdict, reason) => feedback.mutate({ findingId: document.findings[index].finding_id, sourceAttempt: document.version.source_attempt, revision: document.version.revision, verdict, reason, previousDecision: job.gitlab_gate?.decision })} />
    <details className="advanced-panel"><summary>保留的初审发现 · {job.result?.comments?.length ?? 0} 条</summary><p>初审状态 <Status value={job.status} />，不以补审完成改写原执行事实。</p>{job.result?.comments?.map((item, index) => <article key={index} className="attempt-evidence"><p className="mono file-path">{item.path}</p><FindingDescription content={item.content} /></article>)}</details>
  </section>;
}
