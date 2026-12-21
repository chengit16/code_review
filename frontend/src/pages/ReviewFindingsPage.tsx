/** @description 当前有效发现主列表；URL 保存服务端筛选，选择冻结版本，批量写入继承服务端授权。 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Grid, Button, Input, Modal, Segmented, Select, Space, Tag, Tooltip } from "antd";
import type { TableColumnsType } from "antd";
import { RefreshCw, X } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { apiRequest } from "../api/client";
import { batchFindingFeedback, getReviewFindings } from "../api/reviewFindings";
import type { ReviewFinding } from "../api/reviewFindings";
import type { Repository } from "../api/types";
import { CommitAuthorSelect } from "../ui/CommitAuthorSelect";
import { IconAction } from "../ui/IconAction";
import { ListTime } from "../ui/ListControls";
import { ListTable } from "../ui/ListTable";
import { ReviewNavigation } from "./ReviewNavigation";
import { PageHeader } from "../ui/PageHeader";
import { QueryState } from "../ui/QueryState";
import { formatSeverity } from "../ui/format";

import {
  FALSE_POSITIVE_REASON_MAX_LENGTH,
  FALSE_POSITIVE_REASON_MIN_LENGTH,
  findingFeedbackOptions,
} from "./FindingActions";
import type { FindingFeedbackChoice } from "./FindingActions";
import { ReviewFindingDrawer } from "./ReviewFindingDrawer";
import { feedbackCacheKeys } from "./findingFeedbackCache";

const severityColors: Record<string, string> = { critical: "red", high: "red", medium: "orange", low: "blue" };
const feedbackColors: Record<string, string> = { helpful: "green", false_positive: "red", ignored: "default" };

function cleanExcerpt(text: string): string {
  return text.replace(/^\s*问题描述[：:]\s*/, "").trim();
}

/** 详情导航保留勾选；条件改变则重新挂载，避免把上一范围的选择混入新列表。 */
export function ReviewFindingsPage({ token, canEdit }: {
  /** 内存会话。 */ token: string;
  /** 操作展示权限；服务端继续授权。 */ canEdit: boolean;
}) {
  const [params] = useSearchParams();
  const scope = new URLSearchParams(params);
  scope.delete("finding");
  return <FindingsContent key={scope.toString()} token={token} canEdit={canEdit} />;
}

function FindingsContent({ token, canEdit }: { token: string; canEdit: boolean }) {
  const [params, setParams] = useSearchParams();
  const wide = Grid.useBreakpoint().xl;
  const client = useQueryClient();
  const [targets, setTargets] = useState<ReviewFinding[]>([]);
  const [keyword, setKeyword] = useState(params.get("q") ?? "");
  const [verdict, setVerdict] = useState<FindingFeedbackChoice>("helpful");
  const [confirmTargets, setConfirmTargets] = useState<ReviewFinding[] | null>(null);
  const [batchReason, setBatchReason] = useState("");
  const [batchReasonError, setBatchReasonError] = useState("");
  const [needsReview, setNeedsReview] = useState(false);
  const query = new URLSearchParams(params);
  query.delete("finding");
  if (!query.has("handling")) query.set("handling", "pending");
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = Math.max(1, Number(params.get("page_size")) || 25);
  const findings = useQuery({ queryKey: ["review-findings", query.toString()], queryFn: ({ signal }) => getReviewFindings(token, query.toString(), signal), refetchInterval: targets.length ? false : 15000 });
  const repositories = useQuery({ queryKey: ["repositories"], queryFn: ({ signal }) => apiRequest<Repository[]>(token, "/api/repositories", { signal }) });
  const batch = useMutation({
    mutationFn: ({ frozen, reason }: { frozen: ReviewFinding[]; reason?: string }) =>
      batchFindingFeedback(token, frozen.map(({ job_id, finding_id, source_attempt, revision }) => ({ job_id, finding_id, source_attempt, revision })), verdict, reason),
    onSuccess: async (result) => {
      // 仅移除明确成功项；失败身份和版本保持原样，须显式重新核对后才能提交。
      setTargets((current) => current.filter((item) => !result.results.some((row) => row.finding_id === item.finding_id && row.status === "updated")));
      setNeedsReview(result.updated !== result.results.length);
      await Promise.all(feedbackCacheKeys.map((key) => client.invalidateQueries({ queryKey: [key] })));
    },
    onError: () => setNeedsReview(true),
  });
  const confirming = confirmTargets !== null;
  const locked = batch.isPending || confirming;
  function applyFilters(filters: Record<string, string>) {
    if (locked) return;
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete("finding");
    for (const [key, value] of Object.entries(filters)) {
      if (value) next.set(key, value); else next.delete(key);
    }
    setParams(next);
  }
  function selectDetail(value: string | null) {
    const next = new URLSearchParams(params);
    if (value) next.set("finding", value); else next.delete("finding");
    setParams(next);
  }
  function submit() {
    setBatchReason("");
    setBatchReasonError("");
    setConfirmTargets(targets.map((item) => ({ ...item })));
  }
  async function confirmBatchSubmit() {
    if (!confirmTargets) return;
    const trimmedReason = batchReason.trim();
    if (verdict === "false_positive" && trimmedReason.length < FALSE_POSITIVE_REASON_MIN_LENGTH) {
      setBatchReasonError(`请至少填写 ${FALSE_POSITIVE_REASON_MIN_LENGTH} 个字的误报理由`);
      return;
    }
    const frozen = confirmTargets;
    setConfirmTargets(null);
    setBatchReasonError("");
    try {
      await batch.mutateAsync({ frozen, reason: verdict === "false_positive" ? trimmedReason : undefined });
    } catch {
      /* Mutation 已保留失败与冻结目标，在列表中继续核对，不留可重复提交的旧确认框。 */
    }
  }
  return <div className="page"><PageHeader title="评审发现" inlineActions actions={<IconAction label="刷新发现" icon={<RefreshCw size={16} />} disabled={locked} loading={findings.isFetching} onClick={() => void findings.refetch()} />} />
    <ReviewNavigation />
    <section className="list-surface">
      <div className="finding-list-topbar">
        <Segmented aria-label="发现处理状态" disabled={locked} value={query.get("handling") ?? "pending"} onChange={(value) => applyFilters({ handling: String(value) })} options={[{ value: "pending", label: "待处理" }, { value: "handled", label: "已处理" }, { value: "all", label: "全部发现" }]} />
        <div className="finding-list-summary-meta">
          <span role="status">{findings.data ? `共 ${findings.data.total} 条发现` : "正在读取发现"}</span>
          {canEdit && <small>勾选左侧可批量反馈</small>}
        </div>
      </div>
      <Space wrap className="finding-list-filters">
        <div><Select virtual={false} aria-label="发现项目" disabled={locked} value={params.get("repository_id") ?? "all"} onChange={(value) => applyFilters({ repository_id: value === "all" ? "" : value })} options={[{ value: "all", label: "全部项目" }, ...(repositories.data ?? []).map((item) => ({ value: String(item.id), label: item.name }))]} /></div>
        <div><Select virtual={false} aria-label="发现级别" disabled={locked} value={params.get("severity") ?? "all"} onChange={(value) => applyFilters({ severity: value === "all" ? "" : value })} options={[{ value: "all", label: "全部级别" }, ...["critical", "high", "medium", "low", "unclassified"].map((value) => ({ value, label: formatSeverity(value) }))]} /></div>
        <CommitAuthorSelect token={token} scope="findings" repository={params.get("repository_id") ?? ""} value={params.get("author") ?? ""} legacyKeyword={params.get("commit_author") ?? ""} disabled={locked} onChange={(author) => applyFilters({ author, commit_author: "" })} />
        <div><Select virtual={false} aria-label="发现价值反馈" disabled={locked} value={params.get("feedback") ?? "all"} onChange={(value) => applyFilters({ feedback: value === "all" ? "" : value })} options={[{ value: "all", label: "全部反馈" }, { value: "unmarked", label: "未评价" }, ...findingFeedbackOptions.map(({ value, label }) => ({ value, label }))]} /></div>
        <form onSubmit={(event) => { event.preventDefault(); applyFilters({ q: keyword.trim() }); }}>
          <Space>
            <Input aria-label="搜索发现" placeholder="搜索描述或文件" value={keyword} maxLength={200} disabled={locked} onChange={(event) => setKeyword(event.target.value)} />
            <Button type="primary" htmlType="submit" disabled={locked}>搜索</Button>
          </Space>
        </form>
        <Button aria-label="重置筛选" title="重置筛选" icon={<X size={15} />} disabled={locked} onClick={() => { setKeyword(""); setParams({ handling: "pending" }); }} />
      </Space>
      {(params.has("since") || params.get("category") || params.get("issue_id")) && <p className="list-secondary">{params.has("since") ? `时间范围：${params.get("since")} 至 ${params.get("until")}` : "全部时间"}{params.get("category") && ` · 类别 ${params.get("category")}`}{params.get("issue_id") && ` · 关联问题 #${params.get("issue_id")}`}</p>}
      <QueryState loading={repositories.isPending} error={repositories.error} onRetry={() => void repositories.refetch()} />
      <QueryState loading={findings.isLoading} error={findings.error} onRetry={() => void findings.refetch()} />
      {targets.length > 0 && <div className="finding-list-batch"><Space wrap><strong>已选 {targets.length} 条</strong><Select virtual={false} aria-label="批量价值反馈" disabled={locked || needsReview} value={verdict} onChange={setVerdict} options={findingFeedbackOptions.map(({ value, label }) => ({ value, label }))} /><Button type="primary" disabled={locked || needsReview || findings.isFetching || Boolean(findings.error)} onClick={submit}>批量反馈</Button><Button disabled={locked} onClick={() => { setTargets([]); setNeedsReview(false); batch.reset(); }}>清除选择</Button></Space></div>}
      {(batch.error || needsReview) && <div role="alert"><p>{batch.error?.message ?? "部分发现未写入，失败项与原版本已保留。"}请核对失败目标，刷新并重新勾选后提交。</p><ul>{targets.map((item) => <li key={item.finding_id}>{item.finding_id} · 版本 {item.source_attempt}/{item.revision}</li>)}</ul><Button disabled={locked} onClick={async () => { await findings.refetch(); setTargets([]); setNeedsReview(false); batch.reset(); }}>刷新并重新选择</Button></div>}
      {batch.data && <p role="status">批量反馈成功 {batch.data.updated} 条，失败 {batch.data.results.length - batch.data.updated} 条。</p>}
      <div className={wide && (params.has("finding")) ? "review-split" : undefined}><div className="review-records">
      <ListTable rowKey="finding_id" dataSource={findings.data?.items ?? []} loading={findings.isFetching} onOpenRow={(item) => selectDetail(item.finding_id)} rowLabel={(item) => `查看发现 ${item.finding_id}`} rowClassName={(item) => item.finding_id === params.get("finding") ? "review-selected-row" : ""} scroll={{ x: wide && params.get("finding") ? 420 : 960 }} locale={{ emptyText: "当前条件没有评审发现" }} rowSelection={canEdit ? { selectedRowKeys: targets.map((item) => item.finding_id), preserveSelectedRowKeys: true, getCheckboxProps: () => ({ disabled: locked || needsReview || findings.isFetching || Boolean(findings.error) }), onChange: (_, rows) => setTargets((current) => rows.map((item) => current.find((target) => target.finding_id === item.finding_id) ?? { ...item })) } : undefined}
        pagination={{ current: page, pageSize, total: findings.data?.total, showSizeChanger: true, pageSizeOptions: [10, 25, 50, 100], disabled: locked, onChange: (value, size) => { const next = new URLSearchParams(params); next.delete("finding"); next.set("page", String(size !== pageSize ? 1 : value)); next.set("page_size", String(size)); setParams(next); } }} columns={([
          { title: "发现 / 文件", key: "finding", render: (_, item) => <div className="finding-cell-content">{wide && params.has("finding") && <div className="finding-list-key"><Tag color={severityColors[item.severity]}>{formatSeverity(item.severity)}</Tag><span className="mono">{item.finding_id}</span></div>}<Button type="link" className="finding-list-summary finding-summary-clamped" title="打开完整发现" onClick={() => selectDetail(item.finding_id)}>{cleanExcerpt(item.excerpt)}</Button><p className="mono finding-file-path" title={item.path}>{item.path}</p></div> },
          { title: "任务 / 项目", key: "job", width: 132, render: (_, item) => <div className="finding-job-cell"><Link to={`/jobs/${item.job_id}#job-result`}>任务 #{item.job_id}</Link><span className="finding-repo-name" title={item.repository_name}>{item.repository_name}</span></div> },
          { title: "提交人", dataIndex: "commit_author", width: 98, render: (value: string | null) => value?.trim() || "未记录" },
          { title: "严重级别", dataIndex: "severity", width: 84, render: (value: string) => <Tag color={severityColors[value]}>{formatSeverity(value)}</Tag> },
          { title: "反馈状态", key: "feedback", width: 108, render: (_, item) => {
            const option = findingFeedbackOptions.find((entry) => entry.value === item.feedback);
            if (option) {
              const tag = <Tag color={feedbackColors[option.value]}>{option.label}</Tag>;
              const reason = item.feedback === "false_positive" ? item.feedback_reason?.trim() : "";
              return reason ? <Tooltip title={`误报理由：${reason}`}>{tag}</Tooltip> : tag;
            }
            return item.handling === "handled" ? <Tag color="green">已处理</Tag> : <span className="finding-pending-state"><i aria-hidden="true" />待反馈</span>;
          } },
          { title: "发现时间", dataIndex: "generated_at", width: 120, render: (value: string) => <ListTime value={value} /> },
        ] satisfies TableColumnsType<ReviewFinding>).filter((column) => !wide || !params.get("finding") || ["finding", "job", "feedback"].includes(String("key" in column ? column.key : "")))} />
      </div>{params.get("finding") && <ReviewFindingDrawer inline={wide} key={params.get("finding")} token={token} findingId={params.get("finding") ?? ""} canEdit={canEdit} onClose={() => selectDetail(null)} />}</div>
    </section>
    <Modal
      open={confirmTargets !== null}
      title={`确认将 ${confirmTargets?.length ?? 0} 条发现反馈为“${findingFeedbackOptions.find((item) => item.value === verdict)?.label}”？`}
      okText="确认反馈"
      cancelText="返回核对"
      destroyOnHidden
      onCancel={() => { setConfirmTargets(null); setBatchReasonError(""); }}
      onOk={() => void confirmBatchSubmit()}
    >
      <p>仅更新所选发现的价值反馈。</p>
      <ul>{confirmTargets?.map((item) => <li key={item.finding_id}>{item.repository_name} · 任务 #{item.job_id} · {item.path}</li>)}</ul>
      {verdict === "false_positive" && <div className="finding-reason-modal">
        <Input.TextArea
          aria-label="误报理由"
          placeholder="请说明批量误报的统一理由（至少 2 个字）"
          value={batchReason}
          autoSize={{ minRows: 3, maxRows: 5 }}
          maxLength={FALSE_POSITIVE_REASON_MAX_LENGTH}
          showCount
          status={batchReasonError ? "error" : undefined}
          onChange={(event) => {
            setBatchReason(event.target.value);
            if (batchReasonError && event.target.value.trim().length >= FALSE_POSITIVE_REASON_MIN_LENGTH) {
              setBatchReasonError("");
            }
          }}
        />
        {batchReasonError && <p className="form-error finding-reason-error" role="alert">{batchReasonError}</p>}
      </div>}
    </Modal>
  </div>;
}
