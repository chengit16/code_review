/** @description 任务发现按持久化反馈展示已处理和待处理；筛选保留原始索引，不修改跟进问题。 */
import { Button, Select, Tag } from "antd";
import { ChevronsDownUp, ChevronsUpDown, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";

import type { ReviewComment, ReviewJobDetail } from "../api/types";
import { formatCategory, formatSeverity } from "../ui/format";

import { FindingActions, findingFeedbackOptions, isFindingHandled } from "./FindingActions";
import type { FindingFeedbackChoice, FindingVerdict } from "./FindingActions";
import { FindingDescription, hasExpandableFindingSections } from "./FindingDescription";
import "../styles/findings.css";

const severityColors: Record<string, string> = { critical: "red", high: "red", medium: "gold", low: "blue" };

/** 构造 GitLab 精确文件行直达链接；缺少仓库地址或提交 SHA 时返回 null。 */
function buildFileLineUrl(commitUrl?: string, commitSha?: string, path?: string, line?: number): string | null {
  if (!commitUrl || !commitSha || !path) return null;
  const marker = commitUrl.indexOf("/-/");
  if (marker < 0) return null;
  const projectBase = commitUrl.slice(0, marker);
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const anchor = line && line > 0 ? `#L${line}` : "";
  return `${projectBase}/-/blob/${encodeURIComponent(commitSha)}/${encodedPath}${anchor}`;
}

/** 从误报理由或发现正文中提炼初始评审规则草稿文案，供管理员进一步调整。 */
function buildRuleDraftText(content: string, reason?: string): string {
  const trimmedReason = (reason ?? "").trim();
  if (trimmedReason) {
    const conciseReason = trimmedReason.length > 100 ? `${trimmedReason.slice(0, 100)}…` : trimmedReason;
    return `避免以下误报：${conciseReason}`;
  }
  const firstLine = content
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:\*{0,2})?(?:问题描述|标题)[：:]\s*(?:\*{0,2})?/, "").trim())
    .find(Boolean) ?? "";
  const concise = firstLine.length > 100 ? `${firstLine.slice(0, 100)}…` : firstLine;
  return concise ? `避免以下误报：${concise}` : "请补充需要排除的误报场景与评审约束";
}

/** 文件、级别和反馈筛选只改变视图，服务端继续校验原始发现索引。 */
export function FindingsPanel({ comments, findingIds, findingSources, highlightedFinding, feedback, feedbackReasons = {}, issueIds = {}, issueStatuses = {}, status, coverageWaived, onFeedback, pending, canEdit = true, canFeedback = canEdit, initialIssueState = "all", repositoryId, commitUrl, commitSha }: {
  /** OCR 发现原始顺序。 */ comments: ReviewComment[];
  /** 聚合后的稳定来源身份，不作为旧接口索引。 */ findingIds?: string[];
  /** 从样本或发现列表带入的稳定发现编号。 */ highlightedFinding?: string;
  /** 每条发现的可读来源。 */ findingSources?: string[];
  /** 原始索引对应的人工标记。 */ feedback: Record<number, FindingVerdict>;
  /** 原始索引对应的误报理由说明。 */ feedbackReasons?: Record<number, string>;
  /** 当前尝试中原始发现索引对应的待跟进问题。 */ issueIds?: Record<number, number>;
  /** 关联问题的处置状态；仅对已人工处置的问题保留详情卡片上的历史入口，不参与发现反馈筛选。 */ issueStatuses?: ReviewJobDetail["issue_statuses"];
  /** 任务当前状态。 */ status: string;
  /** 是否有未审核豁免文件。 */ coverageWaived: boolean;
  /** 发送原始索引、新标记及可选误报理由。 */ onFeedback: (index: number, verdict: FindingFeedbackChoice | null, reason?: string) => void;
  /** 保存期间禁止重复触发。 */ pending: boolean;
  /** 控制管理员快捷入口（如沉淀到评审规则）。 */ canEdit?: boolean;
  /** 控制发现价值反馈按钮显隐；默认与 canEdit 相同。 */ canFeedback?: boolean;
  /** 详情直达的初始反馈处理视图；兼容旧 open 地址为尚未反馈，不提交问题处置。 */ initialIssueState?: "all" | "open";
  /** 所属项目 ID，用于误报一键带入项目评审规则草稿。 */ repositoryId?: number;
  /** 提交对应的 GitLab 链接，用于构造文件行直达外链。 */ commitUrl?: string;
  /** 本次评审提交 SHA。 */ commitSha?: string;
}) {
  const target = useRef<HTMLElement>(null);
  const hasTarget = Boolean(highlightedFinding && findingIds?.includes(highlightedFinding));
  useEffect(() => {
    if (!hasTarget) return;
    target.current?.focus({ preventScroll: true });
    target.current?.scrollIntoView?.({ block: "nearest" });
  }, [hasTarget, highlightedFinding]);
  const [severity, setSeverity] = useState("all");
  const [file, setFile] = useState("all");
  const [verdict, setVerdict] = useState("all");
  const [issueState, setIssueState] = useState<string>(initialIssueState);
  const [expandAll, setExpandAll] = useState(true);
  const [expandedOverrides, setExpandedOverrides] = useState<Record<string, boolean>>({});
  const files = [...new Set(comments.map((comment) => comment.path))].sort();
  // 筛选不改变原始索引；发现有反馈即已处理，跟进问题的修复记录不影响此视图。
  const visible = comments.map((comment, index) => ({ comment, index })).filter(({ comment, index }) =>
    ((severity === "all" || (comment.severity ?? "none") === severity) &&
    (file === "all" || comment.path === file) &&
    (issueState === "all" || (issueState === "handled" ? isFindingHandled(feedback[index]) : !isFindingHandled(feedback[index]))) &&
    (verdict === "all" || (feedback[index] === "fixed" ? "unmarked" : feedback[index] ?? "unmarked") === verdict)));
  const hasExpandableDetails = useMemo(
    () => comments.some((comment) => hasExpandableFindingSections(comment.content)),
    [comments],
  );
  const canSubmit = !pending && ["complete", "partial", "failed", "skipped"].includes(status);
  const filtersLocked = pending;
  function toggleAllEvidence() {
    setExpandAll((current) => !current);
    setExpandedOverrides({});
  }
  function toggleCardEvidence(cardKey: string) {
    setExpandedOverrides((current) => {
      const currentlyExpanded = current[cardKey] ?? expandAll;
      return { ...current, [cardKey]: !currentlyExpanded };
    });
  }

  return <section className="section findings-section">
    <div className="findings-head">
      <div className="findings-title"><h2>评审发现</h2><span>{visible.length} / {comments.length} 条</span></div>
      {comments.length > 0 && <div className="finding-filters">
        <div><Select size="small" disabled={filtersLocked} aria-label="发现的严重级别" value={severity} onChange={setSeverity} options={[{ value: "all", label: "全部级别" }, ...[...new Set(comments.map((comment) => comment.severity ?? "none"))].map((value) => ({ value, label: value === "none" ? "未分级" : formatSeverity(value) }))]} /></div>
        <div><Select size="small" disabled={filtersLocked} aria-label="发现的文件" value={file} onChange={setFile} options={[{ value: "all", label: "全部文件" }, ...files.map((value) => ({ value, label: value }))]} /></div>
        <div><Select size="small" disabled={filtersLocked} aria-label="发现的反馈" value={verdict} onChange={setVerdict} options={[{ value: "all", label: "全部反馈" }, { value: "unmarked", label: "未评价" }, ...findingFeedbackOptions.map(({ value, label }) => ({ value, label }))]} /></div>
        <div><Select size="small" virtual={false} disabled={filtersLocked} aria-label="发现的处理状态" value={issueState} onChange={setIssueState} options={[{ value: "all", label: "全部处理状态" }, { value: "open", label: "待处理" }, { value: "handled", label: "已处理" }]} /></div>
        {hasExpandableDetails && <Button size="small" disabled={filtersLocked} className="finding-expand-all-btn"
          icon={expandAll ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
          onClick={toggleAllEvidence}>{expandAll ? "收起全部依据" : "展开全部依据"}</Button>}
      </div>}
    </div>
    {highlightedFinding && !hasTarget && <p className="coverage-note" role="status">当前版本没有这条发现，可在历史报告中核对来源。</p>}
    {visible.length ? <div className="findings">{visible.map(({ comment, index }) => {
      const handled = isFindingHandled(feedback[index]);
      const cardKey = findingIds?.[index] ?? `${comment.path}-${index}`;
      const isExpanded = expandedOverrides[cardKey] ?? expandAll;
      const locationText = `${comment.path}${comment.start_line ? `:${comment.start_line}` : ""}`;
      const fileLineUrl = buildFileLineUrl(commitUrl, commitSha, comment.path, comment.start_line);
      const showRuleShortcut = Boolean(canEdit && repositoryId != null && feedback[index] === "false_positive");
      const showIssueLink = Boolean(issueIds[index] && issueStatuses[index] && issueStatuses[index] !== "open");
      const savedReason = feedbackReasons[index]?.trim() ?? "";
      return <article className={hasTarget && findingIds?.[index] === highlightedFinding ? "finding finding-card finding-highlighted" : "finding finding-card"}
        ref={hasTarget && findingIds?.[index] === highlightedFinding ? target : undefined} tabIndex={-1} aria-label={`发现 ${index + 1}`} data-severity={comment.severity ?? "none"} key={cardKey}>
        <div className="finding-head">
          <div className="finding-meta"><strong>发现 {index + 1}</strong><Tag color={severityColors[comment.severity ?? ""]}>{formatSeverity(comment.severity)}</Tag><Tag>{formatCategory(comment.category)}</Tag><Tag color={handled ? "green" : "orange"} aria-label={`发现 ${index + 1} 的处理状态`}>{handled ? "已处理" : "待处理"}</Tag></div>
          {fileLineUrl ? <a className="mono finding-path finding-path-link" href={fileLineUrl} target="_blank" rel="noreferrer" title={`在 GitLab 查看 ${locationText}`}><span>{locationText}</span><ExternalLink size={12} aria-hidden="true" /></a> : <span className="mono finding-path" title={locationText}>{locationText}</span>}
        </div>
        <div className="finding-body">
          {findingSources?.[index] && <small className="finding-source">{findingSources[index]}</small>}
          <FindingDescription content={comment.content} compact={!isExpanded} onToggleExpand={() => toggleCardEvidence(cardKey)} expandDisabled={filtersLocked} />
          {feedback[index] === "false_positive" && savedReason && <p className="finding-feedback-reason"><strong>误报理由：</strong><span>{savedReason}</span></p>}
        </div>
        <div className="finding-footer">
          <div className="finding-footer-links">
            {showIssueLink && <Link className="finding-issue-link" to={`/issues?issue=${issueIds[index]}`}>
              跟进问题 #{issueIds[index]}
            </Link>}
            {showRuleShortcut && <Link className="finding-rule-link" to={`/review-rules?${new URLSearchParams({
              repository: String(repositoryId),
              draft_path: comment.path,
              draft_rule: buildRuleDraftText(comment.content, savedReason),
            })}`}>
              沉淀到评审规则 →
            </Link>}
          </div>
          {canFeedback && <FindingActions index={index} marked={feedback[index]} reason={savedReason}
            canSubmit={canSubmit} onFeedback={onFeedback} />}
        </div>
      </article>;
    })}</div> : <p className="empty-inline">{comments.length === 0 && status === "complete" && !coverageWaived ? "评审完成，未发现问题" : comments.length ? "没有符合筛选条件的发现" : "暂无可展示的发现"}</p>}
  </section>;
}
