/** @description 按稳定身份展开当前发现，复用描述与反馈控件；冲突保留操作版本并要求显式刷新。 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Drawer, Tag } from "antd";
import { X } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import { getReviewFinding } from "../api/reviewFindings";
import { setFindingFeedback } from "../api/reviewConclusions";
import { IconAction } from "../ui/IconAction";
import { QueryState } from "../ui/QueryState";
import { formatSeverity } from "../ui/format";

import { FindingActions } from "./FindingActions";
import type { FindingFeedbackChoice } from "./FindingActions";
import { FindingDescription } from "./FindingDescription";
import { feedbackCacheKeys } from "./findingFeedbackCache";
import "../styles/findings.css";

/** 关闭不改变反馈；只有管理员显示写入按钮，服务端仍校验角色和版本。 */
export function ReviewFindingDrawer({ token, findingId, canEdit, onClose, inline = false }: {
  /** 宽屏选中记录后在列表旁显示证据。 */ inline?: boolean;
  /** 内存会话。 */ token: string;
  /** URL 中的主身份。 */ findingId: string;
  /** 仅控制操作显示。 */ canEdit: boolean;
  /** 返回列表并清理详情地址。 */ onClose: () => void;
}) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["review-finding", findingId], queryFn: ({ signal }) => getReviewFinding(token, findingId, signal) });
  const feedback = useMutation({
    mutationFn: ({ verdict, reason, source_attempt, revision, job_id }: { verdict: FindingFeedbackChoice | null; reason?: string; source_attempt: number; revision: number; job_id: number }) => setFindingFeedback(token, job_id, findingId, { source_attempt, revision }, verdict, reason),
    // 保存后刷新所有同源视图；失败不替换冻结的输入或自动重试。
    onSuccess: async () => { await Promise.all(feedbackCacheKeys.map((key) => client.invalidateQueries({ queryKey: [key] }))); },
  });
  const finding = query.data;
  const savedReason = finding?.feedback_reason?.trim() ?? "";
  const location = useLocation();
  const content = <>
    <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} />
    {feedback.error && <div role="alert"><p>{feedback.error.message}，请刷新后重试。</p><Button size="small" onClick={async () => { await query.refetch(); feedback.reset(); }}>刷新并重新核对</Button></div>}
    {finding && <><div className="finding-evidence-heading"><div><Link to={`/jobs/${finding.job_id}?finding_id=${encodeURIComponent(finding.finding_id)}#job-result`} state={{ reviewBack: location.pathname + location.search }}>任务 #{finding.job_id}</Link> · {finding.repository_name} · 提交人 {finding.commit_author?.trim() || "未记录"}</div>
      <div><Tag>{formatSeverity(finding.severity)}</Tag><Tag color={finding.handling === "handled" ? "green" : "orange"}>{finding.handling === "handled" ? "已处理" : "待处理"}</Tag></div></div>
      <section className="finding-evidence-content" aria-label="发现证据"><p className="mono file-path">{finding.path}{finding.start_line ? `:${finding.start_line}` : ""}</p>
      <FindingDescription content={finding.content} /></section>
      {finding.feedback === "false_positive" && savedReason && <p className="finding-feedback-reason"><strong>误报理由：</strong><span>{savedReason}</span></p>}
      {canEdit && <div className="finding-evidence-actions"><FindingActions index={0} marked={finding.feedback === "unmarked" ? undefined : finding.feedback} reason={savedReason} canSubmit={!feedback.isPending && !feedback.error && !query.isFetching && !query.error} onFeedback={(_, verdict, reason) => feedback.mutate({ ...finding, verdict, reason })} /></div>}
      {finding.issue_id && <p><Link to={`/issues?issue=${finding.issue_id}&status=all`}>查看原问题 #{finding.issue_id} 的修复记录与跨任务历史</Link></p>}
    </>}
  </>;
  if (inline) return <section className="review-evidence">
    {wideHeading("评审发现详情", onClose, feedback.isPending)}
    {content}
  </section>;
  return <Drawer open title="评审发现详情" size="min(800px, 100vw)" onClose={feedback.isPending ? undefined : onClose} closable={!feedback.isPending} mask={{ closable: !feedback.isPending }}>{content}</Drawer>;
}

function wideHeading(title: string, onClose: () => void, disabled: boolean) {
  return <div className="section-head"><h2>{title}</h2><IconAction label="关闭" hint="关闭评审发现详情" type="text" size="small" icon={<X size={16} />} disabled={disabled} onClick={onClose} /></div>;
}
