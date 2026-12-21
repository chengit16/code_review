/** @description 任务 Ant Design 表格；桌面扫描主结论，窄屏使用摘要列，选择范围由父页维护。 */
import { Checkbox, Divider, Grid, Table, Tag, Tooltip } from "antd";
import type { TableColumnsType } from "antd";
import { Eye, GitBranch } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import type { ReviewJob } from "../../api/types";
import { Status } from "../../ui/Status";
import { formatTime } from "../../ui/format";
import { detailRowProps } from "../../ui/detailRow";
import { JobTimeFacts } from "../JobExecution";
import { TaskDelete } from "../TaskDelete";

import { IssueSummary } from "./TaskIssueSummary";

/** 使用同一份服务端事实构造桌面和窄屏，不把费用或缺失耗时改写为零。 */
export function JobsTable({ token, items, canEdit, canDelete = canEdit, selectable, targets, disabled, onSelect, detailPath, loading, failed }: {
  /** 内存管理凭据，仅由删除 Service 发送同源请求。 */ token: string;
  /** 当前页任务。 */ items: ReviewJob[];
  /** 控制批量选择与操作列显隐，服务端仍负责授权。 */ canEdit: boolean;
  /** 控制删除按钮显隐；默认跟随 canEdit。 */ canDelete?: boolean;
  /** 本页允许重审的终态编号。 */ selectable: number[];
  /** 当前显式勾选与允许集合的交集。 */ targets: number[];
  /** 查询或确认期间冻结选择。 */ disabled: boolean;
  /** 更新本页选择，不隐式选择其他页。 */ onSelect: (ids: number[]) => void;
  /** 包含当前筛选 URL 的详情路径。 */ detailPath: (id: number) => string;
  /** 首次加载反馈。 */ loading: boolean;
  /** 查询失败时不展示无任务结论。 */ failed: boolean;
}) {
  const screens = Grid.useBreakpoint();
  const navigate = useNavigate();
  const location = useLocation();
  const compact = !screens.md;
  function deleteAction(job: ReviewJob) {
    return <TaskDelete token={token} target={job} compact back={`${location.pathname}${location.search}`}
      disabled={disabled || Boolean(job.active_recovery_id)} />;
  }
  const cell = (label: string) => ({ className: "jobs-fact-cell", "data-label": label });
  const desktop: TableColumnsType<ReviewJob> = [
    {
      title: "任务 / 目标分支", key: "source", width: "22%", onCell: () => cell("任务 / 目标分支"),
      render: (_, job) => <div className="jobs-source">
        <div className="jobs-source-heading">
          <Link aria-label={`查看任务 ${job.id}`} title={`${job.repository_name} #${job.id}`} to={detailPath(job.id)}>
            <span className="jobs-id-prefix mono">#{job.id}</span>
            <span>{job.repository_name || `任务 #${job.id}`}</span>
          </Link>
          {job.mr_iid > 0 && job.source !== "push" && <span className="jobs-id-badge mono">!{job.mr_iid}</span>}
        </div>
        <TaskSource job={job} />
      </div>,
    },
    { title: "提交人", dataIndex: "commit_author", width: "13%", ellipsis: { showTitle: true }, onCell: () => cell("提交人"), render: (value: string | null) => value?.trim() || <span className="jobs-muted-text">未记录</span> },
    { title: "评审状态", key: "result", width: "15%", onCell: () => cell("评审状态"), render: (_, job) => <ReviewState job={job} /> },
    { title: "发现与反馈", key: "issues", width: "19%", onCell: () => cell("发现与反馈"), render: (_, job) => <IssueSummary job={job} /> },
    { title: "飞书", key: "notification", width: "11%", onCell: () => cell("飞书"), render: (_, job) => <Notification job={job} /> },
    { title: "创建 / 执行", key: "created", width: "12%", onCell: () => cell("创建 / 执行"), render: (_, job) => <div className="jobs-time-stack">
      <time className="jobs-created-time" title={formatTime(job.created_at)}>{shortCreatedAt(job.created_at)}</time>
      <JobTimeFacts job={job} compact />
    </div> },
  ];
  const mobile: TableColumnsType<ReviewJob> = [{ title: "任务与评审摘要", key: "summary", render: (_, job) => <div className="task-mobile-summary jobs-mobile-summary">
    <div className="jobs-mobile-heading"><Link aria-label={`查看任务 ${job.id}`} to={detailPath(job.id)}>任务 #{job.id} · {job.repository_name}</Link><ReviewState job={job} /></div>
    <TaskSource job={job} /><IssueSummary job={job} />{["running", "queued"].includes(job.status) && <JobTimeFacts job={job} compact />}<details><summary>提交、耗时与通知</summary><span>提交人：{job.commit_author?.trim() || "未记录"}</span>{!["running", "queued"].includes(job.status) && <JobTimeFacts job={job} compact />}<span>创建：{formatTime(job.created_at)}</span><Notification job={job} /></details>
    {canEdit && <div className="table-icon-actions"><Tooltip title="查看详情"><Link className="table-icon-link" aria-label={`查看任务 ${job.id} 详情`} to={detailPath(job.id)}><Eye size={15} /></Link></Tooltip>{canDelete && <><Divider type="vertical" className="table-icon-divider" />{deleteAction(job)}</>}</div>}
  </div> }];
  const selection: TableColumnsType<ReviewJob> = canEdit ? [{ key: "selection", width: compact ? 40 : 42,
    title: <Checkbox aria-label="全选本页可重审任务" checked={targets.length > 0 && targets.length === selectable.length} indeterminate={targets.length > 0 && targets.length < selectable.length} disabled={disabled || !selectable.length} onChange={(event) => onSelect(event.target.checked ? selectable : [])} />,
    render: (_, job) => <Checkbox aria-label={`选择任务 ${job.id}`} checked={targets.includes(job.id)} disabled={disabled || !selectable.includes(job.id)} onChange={(event) => onSelect(event.target.checked ? [...targets, job.id] : targets.filter((id) => id !== job.id))} />,
  }] : [];
  const actions: TableColumnsType<ReviewJob> = canEdit && !compact ? [{ title: "操作", key: "actions", width: canDelete ? 96 : 64,
    fixed: "right", render: (_, job) => <div className="table-icon-actions jobs-row-actions"><Tooltip title="查看详情"><Link className="table-icon-link" aria-label={`查看任务 ${job.id} 详情`} to={detailPath(job.id)} onClick={(event) => event.stopPropagation()}><Eye size={15} /></Link></Tooltip>{canDelete && <><Divider type="vertical" className="table-icon-divider" />{deleteAction(job)}</>}</div> }] : [];
  return <section aria-label="评审任务列表" className="jobs-table"><Table<ReviewJob> rowKey="id" columns={[...selection, ...(compact ? mobile : desktop), ...actions]}
    rowClassName={(job) => (job.gate_decision?.startsWith("blocked_") ? "jobs-row-blocked" : "")}
    onRow={(job) => detailRowProps(() => navigate(detailPath(job.id)), `查看任务 ${job.id}`)}
    dataSource={items} loading={loading} pagination={false} size="small" tableLayout="fixed" scroll={compact ? undefined : { x: 1020 }}
    locale={{ emptyText: loading ? "正在读取任务…" : failed ? "任务读取失败，请重新读取，不能据此判断没有任务。" : "当前筛选下没有任务，可清空筛选或检查项目接入。" }} /></section>;
}
function TaskSource({ job }: { job: ReviewJob }) {
  const source = job.source === "push" ? "Push" : job.source === "premerge" ? "合并前 MR" : "合并后 MR";
  if (job.source === "push") {
    return <div className="jobs-source-meta" title={[source, job.target_branch, job.commit_sha].filter(Boolean).join(" · ")}>
      {source}{job.target_branch ? ` · ${job.target_branch}` : ""}{job.commit_sha ? ` · ${job.commit_sha.slice(0, 8)}` : ""}
    </div>;
  }
  return <div className="jobs-source-meta" title={[source, job.mr_iid > 0 ? `!${job.mr_iid}` : "", job.target_branch].filter(Boolean).join(" · ")}>
    <span>{source}</span>
    {job.target_branch && <span className="jobs-branch-inline"><GitBranch size={11} aria-hidden="true" /><span className="mono">{job.target_branch}</span></span>}
  </div>;
}

function Notification({ job }: { job: ReviewJob }) {
  if (!job.delivery_status) return <span className="jobs-dot-status is-empty">未创建</span>;
  const dotClass = job.delivery_status === "sent"
    ? "jobs-dot-status is-success"
    : job.delivery_status === "pending" || job.delivery_status === "sending"
      ? "jobs-dot-status is-info"
      : null;
  return <div className="jobs-compact-cell">{dotClass ? <span className={dotClass}><Status value={job.delivery_status} /></span> : <Status value={job.delivery_status} />}{Boolean(job.recovery_delivery_failed_count) && <small className="table-sub">补充通知失败 {job.recovery_delivery_failed_count} 条</small>}</div>;
}

const GATE_BADGES: Record<string, { label: string; color: string }> = {
  blocked_findings: { label: "门禁阻断", color: "red" },
  blocked_partial: { label: "门禁阻断", color: "red" },
  blocked_failed: { label: "门禁阻断", color: "red" },
  overridden: { label: "人工放行", color: "gold" },
  pass: { label: "门禁放行", color: "green" },
};

function ReviewState({ job }: { job: ReviewJob }) {
  const gateBadge = job.gate_decision ? GATE_BADGES[job.gate_decision] : undefined;
  const isBlocked = Boolean(job.gate_decision?.startsWith("blocked_"));
  const stateValue = job.list_status ?? job.effective_status ?? job.status;
  const isPartial = (job.effective_status ?? job.status) === "partial";
  const dotTone = stateValue === "complete"
    ? "is-success"
    : stateValue === "running"
      ? "is-info"
      : stateValue === "partial"
        ? "is-warning"
        : stateValue === "failed"
          ? "is-danger"
          : "is-muted";
  const secondaryNotes = [
    job.gate_decision === "pass" ? "门禁放行" : "",
    isPartial ? "覆盖不完整" : "",
  ].filter(Boolean);
  return <div className="jobs-compact-cell">
    {isBlocked ? <>
      <span className="jobs-dot-status is-danger">{gateBadge?.label ?? "门禁阻断"}</span>
      <span className="jobs-state-sub-muted jobs-state-sub-aligned"><Status value={stateValue} /></span>
    </> : <>
      <span className={`jobs-dot-status ${dotTone}`}><Status value={stateValue} /></span>
      {secondaryNotes.length > 0 && <span className="jobs-gate-pass-muted">{secondaryNotes.join(" · ")}</span>}
      {gateBadge && job.gate_decision !== "pass" && <Tag color={gateBadge.color} className="jobs-gate-tag jobs-state-sub-aligned">{gateBadge.label}</Tag>}
    </>}
    {job.active_recovery_id ? <small className="jobs-state-sub-aligned">补审{job.active_recovery_status === "queued" ? "排队中" : "运行中"}</small> : job.effective_conclusion && <small className="jobs-state-sub-aligned">补审 v{job.effective_conclusion.revision}</small>}
  </div>;
}


function shortCreatedAt(value: string): string {
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? "时间未知" : date.toLocaleString("zh-CN", {
    year: date.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  });
}
