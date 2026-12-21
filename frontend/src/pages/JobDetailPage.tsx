/** @description 展示单次 OCR 评审的覆盖、发现和可重跑状态。 */

import { Alert, App, Button, Collapse, Modal, Popover, Tag } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Ellipsis, ExternalLink, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";

import { setFindingFeedback } from "../api/reviewConclusions";
import { apiRequest } from "../api/client";
import { getRecoveryEligibility, recoveryReason } from "../api/reviewRecovery";
import { downloadTaskReport } from "../api/tasks";
import type { Repository, ReviewJobDetail } from "../api/types";
import { IconAction } from "../ui/IconAction";
import { ListExcerpt } from "../ui/ListControls";
import { ListTable } from "../ui/ListTable";
import { PageHeader } from "../ui/PageHeader";
import { QueryState } from "../ui/QueryState";
import { Status } from "../ui/Status";
import { formatCost, formatSeverity, formatTime, shortSha } from "../ui/format";

import { AttemptReports } from "./AttemptReports";
import { EffectiveReview } from "./EffectiveReview";
import { FindingsPanel } from "./FindingsPanel";
import { GitLabGatePanel } from "./GitLabGatePanel";
import { JobCoverage, JobDiagnosticSections } from "./JobDiagnosticSections";
import { AttemptTimeline, JobExecution, reviewStageLabel, secondsText } from "./JobExecution";
import { JobFiles } from "./JobFiles";
import { JobNavigation } from "./JobNavigation";
import { ModelUsage, modelUsageTotal } from "./ModelUsage";
import { TaskStop } from "./TaskControls";
import { TaskDelete } from "./TaskDelete";
import type { FindingFeedbackChoice } from "./FindingActions";
import { AgentComparisonPanel } from "./agentComparison/AgentComparisonPanel";

/** 按任务重新挂载详情，防止连续导航时沿用旧任务的发现筛选和操作状态。 */
export function JobDetailPage({ token, canEdit = true, canOperate = canEdit, canFeedback = canOperate }: {
  /** 内存中的管理口令。 */ token: string;
  /** 管理员专属高危/配置操作（删除任务、强制放行、撤销放行、仓库试点、沉淀规则）。 */ canEdit?: boolean;
  /** 评审任务内常规操作（重审、停止、重发通知、门禁重同步、补审、行内发布、运行 Agent）。 */ canOperate?: boolean;
  /** 控制发现价值反馈按钮显隐；默认跟随 canOperate。 */ canFeedback?: boolean;
}) {
  const { id } = useParams();
  return <JobDetail key={id} token={token} canEdit={canEdit} canOperate={canOperate} canFeedback={canFeedback} />;
}

type JobDetailTab = "result" | "comparison" | "execution" | "history";

const TAB_HASH: Record<JobDetailTab, string> = {
  result: "#job-result",
  comparison: "#job-agent-comparison",
  execution: "#job-execution",
  history: "#job-history",
};

const HASH_TO_TAB: Record<string, JobDetailTab> = {
  "#job-result": "result",
  "#job-agent-comparison": "comparison",
  "#job-execution": "execution",
  "#job-cost": "execution",
  "#job-notifications": "execution",
  "#job-history": "history",
};

function resolveInitialTab(hash: string, search: string): JobDetailTab {
  if (HASH_TO_TAB[hash]) return HASH_TO_TAB[hash];
  const params = new URLSearchParams(search);
  if (params.has("agent_comparison")) return "comparison";
  return "result";
}

const BLOCKING_GATE_DECISIONS = new Set(["blocked_findings", "blocked_partial", "blocked_failed"]);

function JobDetail({ token, canEdit, canOperate, canFeedback }: {
  token: string;
  canEdit: boolean;
  canOperate: boolean;
  canFeedback: boolean;
}) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { modal } = App.useApp();
  const location = useLocation();
  const [activeTab, setActiveTab] = useState<JobDetailTab>(() => resolveInitialTab(location.hash, location.search));
  const [gateMergePrompt, setGateMergePrompt] = useState<"pass" | "overridden" | null>(null);
  function selectTab(tab: JobDetailTab, hashOverride?: string) {
    setActiveTab(tab);
    const targetHash = hashOverride ?? TAB_HASH[tab];
    if (location.hash !== targetHash) {
      navigate({ pathname: location.pathname, search: location.search, hash: targetHash }, { replace: true, preventScrollReset: true, state: location.state });
    }
    if (hashOverride) {
      window.requestAnimationFrame(() => {
        document.getElementById(hashOverride.slice(1))?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }
  // 来源保存在 URL 中，刷新和分享仍保留筛选；兼容旧版列表的路由 state。
  const listParams = new URLSearchParams(location.search);
  const highlightedFinding = listParams.get("finding_id") ?? undefined;
  const openFindings = listParams.get("finding_state") === "open" && !highlightedFinding;
  listParams.delete("finding_id");
  listParams.delete("finding_state");
  listParams.delete("agent_comparison");
  const back = listParams.size ? `/jobs?${listParams}` : typeof location.state?.back === "string" && location.state.back.startsWith("/jobs?") ? location.state.back : "/jobs";
  const source = typeof location.state?.reviewBack === "string" && /^\/(findings|issues|events)?(\?|$)/.test(location.state.reviewBack)
    ? location.state.reviewBack : undefined;
  const download = useMutation({ mutationFn: () => downloadTaskReport(token, Number(id)) });
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["job", id], queryFn: ({ signal }) => apiRequest<ReviewJobDetail>(token, `/api/jobs/${id}`, { signal }), refetchInterval: (current) => (["queued", "running"].includes(current.state.data?.status ?? "") || current.state.data?.active_recovery_id) ? 5000 : 30000, enabled: Boolean(id) });
  const repositories = useQuery({ queryKey: ["repositories"], queryFn: ({ signal }) => apiRequest<Repository[]>(token, "/api/repositories", { signal }), staleTime: 60000 });
  useEffect(() => {
    const mapped = HASH_TO_TAB[location.hash];
    if (mapped) setActiveTab(mapped);
  }, [location.hash]);
  const retry = useMutation({ mutationFn: () => apiRequest<{ job_id: number }>(token, `/api/jobs/${id}/retry`, { method: "POST" }), onSuccess: (result) => { void queryClient.invalidateQueries({ queryKey: ["job", id] }); void queryClient.invalidateQueries({ queryKey: ["jobs"] }); void queryClient.invalidateQueries({ queryKey: ["overview"] }); void queryClient.invalidateQueries({ queryKey: ["job-neighbors"] }); if (result.job_id !== Number(id)) navigate(`/jobs/${result.job_id}${back.startsWith("/jobs?") ? back.slice(5) : ""}`, { state: { back } }); } });
  const resend = useMutation({ mutationFn: () => apiRequest<unknown>(token, `/api/jobs/${id}/notification/retry`, { method: "POST" }), onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["job", id] }) });
  async function checkGateTransition(previousDecision: string | undefined) {
    if (!previousDecision || !BLOCKING_GATE_DECISIONS.has(previousDecision)) return;
    const latest = await queryClient.fetchQuery({
      queryKey: ["job", id],
      queryFn: ({ signal }) => apiRequest<ReviewJobDetail>(token, `/api/jobs/${id}`, { signal }),
    });
    const nextDecision = latest.gitlab_gate?.decision;
    if (
      latest.mr_url
      && !latest.superseded
      && latest.mr_state !== "merged"
      && (nextDecision === "pass" || nextDecision === "overridden")
    ) {
      setGateMergePrompt(nextDecision);
    }
  }
  const feedback = useMutation({
    mutationFn: ({ index, verdict, reason, sourceAttempt }: { index: number; verdict: FindingFeedbackChoice | null; reason?: string; sourceAttempt: number; previousDecision?: string }) => setFindingFeedback(token, Number(id), `j${id}:a${sourceAttempt}:c${index}`, { source_attempt: sourceAttempt, revision: 0 }, verdict, reason),
    onSuccess: async (_data, variables) => {
      // 反馈不改变问题处置；刷新发现评价及同源统计，避免旧评价留在缓存。
      await Promise.all(["jobs", "job-neighbors", "job", "review-feedback-summary", "review-issues", "review-issue", "review-effectiveness", "overview", "review-findings", "review-finding"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] })));
      await checkGateTransition(variables.previousDecision);
    },
  });
  const job = query.data;
  const coverage = job?.result?.manifest?.coverage;
  const status = job?.effective_status ?? job?.status;
  const recovery = useQuery({
    queryKey: ["recovery-eligibility", job?.id],
    queryFn: ({ signal }) => getRecoveryEligibility(token, Number(id), signal),
    enabled: status === "partial" && activeTab === "result",
  });
  const summaryTime = job?.status === "queued" ? job.created_at : job?.status === "running" ? job.started_at : job?.finished_at;
  const summaryTokens = modelUsageTotal(job?.result ?? null);
  const findingPending = job?.status === "queued" || job?.status === "running";
  const comments = job?.result?.comments ?? [];
  const issueIds = { ...job?.issue_ids };
  const issueStatuses = { ...job?.issue_statuses };
  if (job?.resolved_finding_issues) {
    comments.forEach((_, index) => {
      const issue = job.resolved_finding_issues?.[`j${job.id}:a${job.attempts}:c${index}`];
      if (issue) { issueIds[index] = issue.id; issueStatuses[index] = issue.status; }
    });
  }
  const excluded = job?.result?.preview?.files.filter((file) => !file.will_review) ?? [];
  const repoName = job?.repository_name
    ?? repositories.data?.find((item) => item.id === job?.repository_id)?.name
    ?? (job?.commit_url || job?.mr_url)?.match(/\/([^/]+)\/-\//)?.[1]
    ?? "";
  const sourceLabel = job?.source === "premerge" ? "合并前 MR" : job?.source === "push" ? "目标分支 Push" : "合并后 MR";
  const isMrJob = Boolean(job && job.source !== "push" && job.mr_iid > 0);
  const mrLifecycle = isMrJob ? (job?.mr_state === "merged" ? "MR 已合并" : job?.mr_state === "opened" ? "MR 未合并" : "MR 状态未核实") : "";
  const effectiveFindings = job?.effective_document?.findings ?? comments;
  const severityRank: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };
  const topSeverity = effectiveFindings.reduce<string | null>((best, item) => {
    const sev = item.severity ?? null;
    if (!sev) return best;
    return !best || (severityRank[sev] ?? 0) > (severityRank[best] ?? 0) ? sev : best;
  }, job?.highest_severity ?? null);
  const topSeverityColor: Record<string, string> = { critical: "red", high: "red", medium: "orange", low: "blue" };
  const showTriggerHistory = Boolean(job && (job.superseded || (job.event_links?.length ?? 0) > 1));
  const singleEvent = job?.event_links?.length === 1 ? job.event_links[0] : null;
  const fileCount = useMemo(() => {
    if (!job) return 0;
    let parsed: unknown = [];
    try { parsed = job.changed_files ? JSON.parse(job.changed_files) : []; } catch { parsed = []; }
    const changed = Array.isArray(parsed)
      ? parsed.filter((item): item is { path: string } => typeof item === "object" && item !== null && typeof (item as { path?: unknown }).path === "string").map((item) => item.path)
      : [];
    const previewPaths = job.result?.preview?.files.map((item) => item.path) ?? [];
    return new Set([...changed, ...previewPaths]).size;
  }, [job]);
  const executionNeedsAttention = Boolean(job && (["partial", "failed"].includes(job.status) || job.active_recovery_id));
  const costNeedsAttention = Boolean(job?.result?.summary?.budget_exceeded || (coverage?.failed.length ?? 0) > 0);
  const notificationFailed = job?.delivery?.status === "failed";
  const tabs: { key: JobDetailTab; label: string; count?: number; dot?: "error" | "warning" }[] = [
    { key: "result", label: "结论与发现", count: effectiveFindings.length },
    { key: "comparison", label: "双评审对比" },
    { key: "execution", label: "执行与费用", dot: notificationFailed ? "error" : (executionNeedsAttention || costNeedsAttention) ? "warning" : undefined },
    { key: "history", label: "文件与历史", count: fileCount > 0 ? fileCount : undefined },
  ];

  return <div className="page job-detail-page">
    <JobNavigation token={token} id={Number(id)} back={back} source={source} />
    <PageHeader
      title={<span className="job-heading">任务 #{id}{repoName ? ` · ${repoName}` : ""}{status && <Status value={status} />}</span>}
      subtitle={job ? <span className="job-header-meta">
        <span>{sourceLabel}{isMrJob ? ` !${job.mr_iid}` : ""}</span>
        {mrLifecycle && <><span>·</span><span>{mrLifecycle}</span></>}
        {job.target_branch && <><span>·</span><span className="mono">{job.target_branch}</span></>}
        <span>·</span>
        <code className="job-sha-chip" title={job.commit_sha}>{shortSha(job.commit_sha)}</code>
        {singleEvent && <><span>·</span><span>事件 #{singleEvent.id}</span></>}
        {job.mr_url && <><span>·</span><a className="job-ext-link" href={job.mr_url} target="_blank" rel="noreferrer">查看 MR <ExternalLink size={13} /></a></>}
        {job.commit_url && <><span>·</span><a className="job-ext-link" href={job.commit_url} target="_blank" rel="noreferrer">查看提交 <ExternalLink size={13} /></a></>}
      </span> : "逐提交评审详情"}
      actions={job && <div className="job-header-actions">
        <IconAction label="下载脱敏报告" icon={<Download size={16} />} loading={download.isPending} onClick={() => download.mutate()} />
        {canOperate && ["complete", "partial", "failed", "skipped"].includes(job.status) && <>
          <Button disabled={resend.isPending || !["failed", "sent"].includes(job.delivery?.status ?? "")} onClick={() => modal.confirm({
            title: `重发任务 #${job.id} 的飞书通知？`,
            content: `项目：${repoName || "未记录"}。通知会投递到该任务对应的飞书配置。已发送的消息可能重复出现。`,
            okText: "确认重发", cancelText: "取消",
            onOk: async () => { await resend.mutateAsync(); },
          })}>重发通知</Button>
          <Button disabled={retry.isPending || Boolean(job.active_recovery_id)} onClick={() => { if (window.confirm(`重新评审任务 #${id}？将再次调用模型并可能产生费用。`)) retry.mutate(); }}>重新评审</Button>
        </>}
        {canEdit && <Popover trigger="click" content={<TaskDelete token={token} target={job} back={back} disabled={Boolean(job.active_recovery_id) || retry.isPending || resend.isPending || feedback.isPending} />}><Button icon={<Ellipsis size={16} />} aria-label="任务更多操作" /></Popover>}
      </div>}
    />
    <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} />
    {(retry.error || resend.error || feedback.error) && <p className="form-error" role="alert">{(retry.error || resend.error || feedback.error)?.message}</p>}
    {feedback.error && <p role="alert">反馈未保存，请刷新核对后重新选择。<Button size="small" onClick={async () => { await query.refetch(); feedback.reset(); }}>刷新并重新核对</Button></p>}
    {job && <>
      {showTriggerHistory && <Collapse className="job-trigger-history" size="small" items={[{
        key: "events", label: "版本与触发记录", extra: job.superseded && <Tag color="orange">此版本已失效</Tag>,
        children: <ol>{job.event_links?.map((event) => <li key={event.id}>{formatTime(event.created_at)} · {event.source === "premerge" ? "合并前触发" : event.source === "push" ? "目标分支 Push" : "MR 合并事件"} · {event.relation === "reused" ? "已关联原任务，未重复评审" : "创建本任务"} · 事件 #{event.id}</li>)}</ol>,
      }]} />}
      {(canOperate && (["queued", "running", "cancelled"].includes(job.status)) || job.failure_stage) && <div className="job-action-row">
        <div className="job-state-actions">
          {canOperate && <TaskStop token={token} id={job.id} status={job.status} stopping={Boolean(job.cancel_requested)} />}
          {canOperate && job.status === "cancelled" && <Button icon={<RotateCcw size={15} />} onClick={() => { if (window.confirm(`重新评审任务 #${id}？将再次调用模型并可能产生费用。`)) retry.mutate(); }} disabled={retry.isPending || Boolean(job.active_recovery_id)}>重新评审</Button>}
          {job.failure_stage && <p className="detail-line">{job.status === "running" ? "当前阶段" : "失败阶段"}：{reviewStageLabel(job.failure_stage)}</p>}
        </div>
      </div>}
      {status === "partial" && activeTab === "result" && <Alert type="warning" showIcon
        title={!job.effective_document && coverage
          ? `已覆盖 ${coverage.completed.length + coverage.reused.length} / ${coverage.selected.length} 个文件 · ${coverage.failed.length} 个失败`
          : "评审覆盖不完整"}
        description={recovery.isError ? "补审资格暂无法核对，请查看执行诊断。" : recovery.data && !recovery.data.eligible ? `当前无法补审：${recoveryReason(recovery.data.reason_code)}` : "已有发现仅对应已覆盖范围。"}
        action={<Button size="small" onClick={() => selectTab("execution", "#job-execution")}>查看未覆盖文件</Button>} />}
      <nav className="job-detail-jump" aria-label="任务详情分区">
        <div className="job-detail-jump-links" role="tablist" aria-label="任务详情页签">
          {tabs.map((tab) => {
            const active = activeTab === tab.key;
            return <button key={tab.key} type="button" role="tab" id={`job-tab-${tab.key}`}
              aria-selected={active} aria-controls={`job-panel-${tab.key}`}
              className={`job-detail-tab${active ? " is-active" : ""}`}
              onClick={() => selectTab(tab.key)}>
              <span>{tab.label}</span>
              {tab.count != null && <span className="job-detail-tab-count">{tab.count}</span>}
              {tab.dot && <span className={`job-detail-tab-dot is-${tab.dot}`} aria-hidden="true" />}
            </button>;
          })}
        </div>
      </nav>
      {download.error && <p className="form-error" role="alert">{download.error.message}</p>}
      {job.error && <div className="detail-error" role="alert">{job.error}<p>{["configuration", "ocr_configuration"].includes(job.failure_stage ?? "") ? <Link to="/settings?tab=model">检查模型配置 →</Link> : <Link to="/repositories">打开项目配置，查看接入诊断 →</Link>}</p></div>}
      {activeTab === "result" && <div id="job-panel-result" role="tabpanel" aria-labelledby="job-tab-result" className="job-tab-panel">
        <GitLabGatePanel
          token={token}
          job={job}
          canEdit={canEdit}
          canResync={canOperate}
          onGateOverridden={(updated) => {
            if (updated.decision === "overridden" && job.mr_url && !job.superseded && job.mr_state !== "merged") {
              setGateMergePrompt("overridden");
            }
          }}
        />
        <div className="job-result-layout"><section id="job-result" className="job-detail-region" aria-label="评审结论与发现">
          {job.effective_document ? <EffectiveReview highlightedFinding={highlightedFinding} token={token} job={job} canEdit={canEdit} canFeedback={canFeedback} initialIssueState={openFindings ? "open" : "all"} onFeedbackSuccess={checkGateTransition} /> : <FindingsPanel highlightedFinding={highlightedFinding} findingIds={comments.map((_, index) => `j${job.id}:a${job.attempts}:c${index}`)} initialIssueState={openFindings ? "open" : "all"} comments={comments} feedback={job.feedback} feedbackReasons={job.feedback_reasons} issueIds={issueIds} issueStatuses={issueStatuses} status={job.status} coverageWaived={Boolean(coverage?.waived.length)} pending={feedback.isPending || Boolean(feedback.error)} canEdit={canEdit} canFeedback={canFeedback} repositoryId={job.repository_id} commitUrl={job.commit_url} commitSha={job.commit_sha} onFeedback={(index, verdict, reason) => feedback.mutate({ index, verdict, reason, sourceAttempt: job.attempts, previousDecision: job.gitlab_gate?.decision })} />}
        </section>
        <aside className="job-result-aside">
      <section className="detail-summary job-summary-card job-summary-compact" aria-label="任务执行摘要"><h2>执行摘要</h2>
        <div>
          <span>评审发现</span>
          <div className="job-summary-val">
            <strong>{findingPending && !effectiveFindings.length ? job.status === "queued" ? "待评审" : "评审中" : `${effectiveFindings.length} 条`}</strong>
            {effectiveFindings.length > 0 && topSeverity && <Tag color={topSeverityColor[topSeverity] ?? "default"}>最高{formatSeverity(topSeverity)}</Tag>}
          </div>
        </div>
        <div>
          <span>提交人</span>
          <div className="job-summary-val"><strong>{job.commit_author?.trim() || "未记录"}</strong></div>
        </div>
        <div>
          <span>执行耗时</span>
          <div className="job-summary-val">
            <strong>{secondsText(job.timing?.cumulative_execution_seconds)}</strong>
            {job.attempts > 1 ? <Tag color="orange">重试 {job.attempts} 次</Tag> : <small className="job-summary-sub">· {job.attempts} 次</small>}
          </div>
        </div>
        {job.result && <div>
          <span>本次初审</span>
          <a href="#job-cost" className="job-summary-link" onClick={(event) => { event.preventDefault(); selectTab("execution", "#job-cost"); }}>
            {summaryTokens?.toLocaleString("zh-CN") ?? "用量未提供"}{summaryTokens != null && " Token"}{job.result.estimated_cost && ` · 预估 ${formatCost(job.result.estimated_cost)}`}
          </a>
        </div>}
        <div>
          <span>{job.status === "queued" ? "创建时间" : job.status === "running" ? "开始时间" : "完成时间"}</span>
          <div className="job-summary-val" title={`创建 ${formatTime(job.created_at)} · 完成 ${formatTime(job.finished_at)}`}>
            <strong>{summaryTime ? formatTime(summaryTime) : "未记录"}</strong>
          </div>
        </div>
      </section>
      <section className="section detail-insight-card delivery-card job-delivery-summary" aria-label="飞书通知">
        <div className="section-head"><h2>飞书通知</h2><a href="#job-notifications" onClick={(event) => { event.preventDefault(); selectTab("execution", "#job-notifications"); }}>查看投递</a></div>
        <div className="delivery-summary"><Status value={job.delivery?.status ?? "未创建"} /><span>尝试 {job.delivery?.attempts ?? 0} 次</span></div>
      </section>
        </aside></div>
      </div>}
      {activeTab === "comparison" && <div id="job-panel-comparison" role="tabpanel" aria-labelledby="job-tab-comparison" className="job-tab-panel">
        <AgentComparisonPanel token={token} jobId={job.id} canEdit={canOperate} canManagePilot={canEdit} onViewResult={() => selectTab("result")} />
      </div>}
      {activeTab === "execution" && <div id="job-panel-execution" role="tabpanel" aria-labelledby="job-tab-execution" className="job-tab-panel">
        {job.result?.summary?.budget_exceeded && <p className="form-error">Token 预算已用尽，本次结果为部分覆盖</p>}
        <div id="job-execution" className="job-execution-layout job-detail-region">
        <JobCoverage job={job} />
        <div className="job-execution-aside">
          <div id="job-cost" className="job-detail-region"><ModelUsage result={job.result} compact /></div>
          <section id="job-notifications" className="section detail-insight-card delivery-card job-detail-region"><div className="section-head"><h2>飞书通知</h2></div><div className="delivery-summary"><Status value={job.delivery?.status ?? "未创建"} /><span>尝试 {job.delivery?.attempts ?? 0} 次</span>{job.delivery?.sent_at && <span>{formatTime(job.delivery.sent_at)}</span>}</div>{job.delivery?.error && <p className="form-error">{job.delivery.error}</p>}</section>
          <Collapse size="small" items={[{
            key: "execution", label: "耗时、范围与逐次执行",
            children: <><JobExecution job={job} /><AttemptTimeline job={job} /></>,
          }]} />
        </div>
        <JobDiagnosticSections token={token} job={job} canEdit={canOperate} />
        </div>
        {job.correlation_id && <p className="coverage-note">诊断 ID：<code className="mono">{job.correlation_id}</code></p>}
      </div>}
      {activeTab === "history" && <div id="job-panel-history" role="tabpanel" aria-labelledby="job-tab-history" className="job-tab-panel">
        <div id="job-history" className="job-history-stack job-detail-region">
          <JobFiles job={job} />
          {job.result?.preview && excluded.length > 0 && <section className="section scope-preview-section"><div className="section-head"><h2>排除文件</h2><span>{excluded.length} 个文件未进入评审</span></div><ListTable rowKey="path" dataSource={excluded} pagination={false} scroll={{ x: 650 }} columns={[
            { title: "文件", key: "path", render: (_, file) => <ListExcerpt text={file.path} /> },
            { title: "原因", key: "reason", render: (_, file) => <ListExcerpt text={file.exclude_reason ?? "未说明"} /> },
          ]} /></section>}
          <AttemptReports token={token} job={job} key={`${job.id}-${job.attempts}`} />
        </div>
      </div>}
    </>}
    <Modal
      open={Boolean(gateMergePrompt && job?.mr_url)}
      title={gateMergePrompt === "overridden" ? "已强制放行 MR 门禁" : "MR 门禁已放行"}
      okText="前往 GitLab 合并"
      cancelText="留在当前页"
      onCancel={() => setGateMergePrompt(null)}
      onOk={() => {
        if (job?.mr_url) window.open(job.mr_url, "_blank", "noopener,noreferrer");
        setGateMergePrompt(null);
      }}
    >
      <p style={{ margin: 0 }}>
        {gateMergePrompt === "overridden"
          ? "当前提交已人工放行，门禁状态正在同步至 GitLab，确定新开页面前往 GitLab 合并页吗？"
          : "当前提交的阻断项已全部处理完成，门禁状态正在同步至 GitLab，确定新开页面前往 GitLab 合并页吗？"}
      </p>
    </Modal>
  </div>;
}
