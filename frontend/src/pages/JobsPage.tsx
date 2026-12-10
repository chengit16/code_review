/** @description 评审任务页编排查询、URL 与当前页选择；不实现 HTTP、调度或服务端授权。 */
import { useQuery } from "@tanstack/react-query";
import { Button, Card, Checkbox, Drawer, Dropdown } from "antd";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import { apiRequest } from "../api/client";
import { searchTasks } from "../api/tasks";
import type { Repository } from "../api/types";
import { RouteButton } from "../ui/RouteButton";
import { PageHeader } from "../ui/PageHeader";
import { ReadFeedback } from "../ui/ReadFeedback";

import { MrTriggerDrawerContent } from "./MrTriggerControls";
import { TaskFilters } from "./TaskFilters";
import { TaskSelectionBar } from "./TaskSelectionBar";
import { JobsPagination } from "./jobs/JobsPagination";
import { JobsTable } from "./jobs/JobsTable";

/** URL 变化重建选择，浏览器前后退不会恢复旧勾选；只读用户不展示写入入口。 */
export function JobsPage({ token, canEdit = true, canDelete = canEdit }: {
  /** 内存中的管理口令。 */ token: string;
  /** 控制任务操作界面（补触发、批量重审）；服务端仍校验角色。 */ canEdit?: boolean;
  /** 控制删除任务按钮显隐；普通研发不可删除任务。 */ canDelete?: boolean;
}) {
  const [params] = useSearchParams();
  return <JobsContent key={params.toString()} token={token} canEdit={canEdit} canDelete={canDelete} />;
}

function JobsContent({ token, canEdit, canDelete }: { token: string; canEdit: boolean; canDelete: boolean }) {
  const [params, setParams] = useSearchParams();
  const [batchPending, setBatchPending] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [mrDrawerOpen, setMrDrawerOpen] = useState(false);
  // 活跃初审或补审短轮询，其余任务低频刷新；查询键隔离每组 URL 条件。
  const jobs = useQuery({ queryKey: ["jobs", "search", params.toString()], queryFn: ({ signal }) => searchTasks(token, params, signal),
    refetchInterval: (query) => query.state.data?.items.some((item) => ["running", "queued"].includes(item.status) || Boolean(item.active_recovery_id)) ? 5000 : 30000 });
  const repositories = useQuery({ queryKey: ["repositories"], queryFn: ({ signal }) => apiRequest<Repository[]>(token, "/api/repositories", { signal }) });
  const items = jobs.data?.items ?? [];
  const selectable = items.filter((item) => ["complete", "partial", "failed", "skipped", "cancelled"].includes(item.status) && !item.active_recovery_id).map((item) => item.id);
  const targets = selected.filter((id) => selectable.includes(id));
  const page = jobs.data?.page ?? Math.max(1, Number(params.get("page")) || 1);
  const pageSize = jobs.data?.page_size ?? Number(params.get("page_size") || 25);
  function applyFilters(next: URLSearchParams) {
    if (batchPending) return;
    // 路由过渡可能在返回时被取消，不能仅依赖 key 重挂载清除旧选择。
    setSelected([]);
    setParams(next);
  }
  function changePage(next: number) { const query = new URLSearchParams(params); query.set("page", String(next)); applyFilters(query); }
  function quickFilter(value: string) {
    const next = new URLSearchParams(params); next.delete("page"); next.delete("status");
    if (params.get("view") === "notification_failed") next.set("notification_failed", "true");
    next.delete("view");
    if (value) next.set("status", value);
    applyFilters(next);
  }
  function quickGateBlocked() {
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete("status");
    if (params.get("view") === "gate_blocked") next.delete("view");
    else next.set("view", "gate_blocked");
    applyFilters(next);
  }
  function detailPath(id: number) { return `/jobs/${id}${params.size ? `?${params}` : ""}`; }
  function quickFeedback(value: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    if (params.get("feedback_state") === value) next.delete("feedback_state");
    else next.set("feedback_state", value);
    applyFilters(next);
  }
  return <div className="page jobs-migration"><PageHeader title="评审任务" actions={
    <div className="row-actions">{canEdit && <Button disabled={batchPending} onClick={() => setMrDrawerOpen(true)}>补触发 MR</Button>}<RouteButton to="/findings">按发现查看</RouteButton><RouteButton to="/events">合并事件记录</RouteButton><Button aria-label="刷新任务" icon={<RefreshCw size={18} />} disabled={batchPending} loading={jobs.isFetching} onClick={() => void jobs.refetch()}>刷新</Button></div>
  } />
    <Card size="small" className="jobs-search-card">
      <div className="jobs-quick-filters" aria-label="任务快捷筛选"><div className="jobs-status-filters">{[["", "全部"], ["queued", "排队中"], ["running", "运行中"], ["complete", "已完成"], ["partial", "部分完成"], ["failed", "失败"]].map(([value, label]) => {
        const active = (params.get("view") ?? params.get("status") ?? "") === value;
        const count = jobs.isSuccess ? jobs.data.status_counts?.[value || "total"] : undefined;
        return <Button key={value || "all"} size="small" type={active ? "primary" : "default"} aria-pressed={active} disabled={batchPending} onClick={() => quickFilter(value)}>{label} <span className="jobs-status-count">{count ?? "—"}</span></Button>;
      })}<Dropdown disabled={batchPending} menu={{ items: [["skipped", "已跳过"], ["cancelled", "已取消"]].map(([key, label]) => ({ key, label: `${label} ${jobs.isSuccess ? jobs.data.status_counts?.[key] ?? "—" : "—"}` })), onClick: ({ key }) => quickFilter(key) }}><Button size="small">更多状态</Button></Dropdown>
        <Button size="small" danger={params.get("view") === "gate_blocked"} type={params.get("view") === "gate_blocked" ? "primary" : "default"} aria-pressed={params.get("view") === "gate_blocked"} disabled={batchPending} onClick={quickGateBlocked}>门禁阻断 <span className="jobs-status-count">{jobs.isSuccess ? jobs.data.gate_blocked_count ?? 0 : "—"}</span></Button></div>
        <div className="jobs-feedback-filters" role="group" aria-label="反馈状态快捷筛选">
          <span className="jobs-feedback-label">反馈状态</span>
          {[["pending", "待反馈"], ["handled", "已反馈"]].map(([value, label]) => {
            const active = params.get("feedback_state") === value;
            const count = jobs.isSuccess ? jobs.data.feedback_counts?.[value] : undefined;
            return <Button key={value} size="small" type={active ? "primary" : "default"} aria-pressed={active} title={value === "pending" ? "仍有发现未反馈的任务，包含部分已反馈" : "当前发现已全部反馈的任务"} disabled={batchPending} onClick={() => quickFeedback(value)}>{label} <span className="jobs-status-count">{count ?? "—"}</span></Button>;
          })}
          <Checkbox
            className="jobs-history-toggle"
            checked={params.get("include_superseded") === "true"}
            disabled={batchPending}
            onChange={(event) => {
              const next = new URLSearchParams(params);
              next.delete("page");
              if (event.target.checked) next.set("include_superseded", "true");
              else next.delete("include_superseded");
              applyFilters(next);
            }}
          >
            显示历史版本
          </Checkbox>
        </div>
      </div>
      <TaskFilters token={token} params={params} repositories={repositories.data ?? []} repositoriesKnown={repositories.isSuccess} disabled={batchPending} onApply={applyFilters} />
      <ReadFeedback name="项目筛选" loading={repositories.isPending} error={repositories.error} onRetry={() => void repositories.refetch()} />
    <ReadFeedback name="任务" loading={false} error={jobs.error} onRetry={() => void jobs.refetch()} />
    {canEdit && <TaskSelectionBar token={token} ids={targets} disabled={jobs.isFetching || Boolean(jobs.error)} onClear={() => setSelected([])} onAccepted={(accepted) => setSelected((current) => current.filter((id) => !accepted.includes(id)))} onPendingChange={setBatchPending} />}
    <JobsTable token={token} items={items} canEdit={canEdit} canDelete={canDelete} selectable={selectable} targets={targets} disabled={jobs.isFetching || batchPending || Boolean(jobs.error)} onSelect={setSelected} detailPath={detailPath} loading={jobs.isPending} failed={Boolean(jobs.error)} />
    <JobsPagination total={jobs.isSuccess ? jobs.data.total : undefined} page={page} pageSize={pageSize} disabled={jobs.isFetching || batchPending || Boolean(jobs.error)} onPage={changePage} onPageSize={(size) => { const next = new URLSearchParams(params); next.set("page_size", String(size)); next.delete("page"); applyFilters(next); }} />
    </Card>
    {canEdit && <Drawer open={mrDrawerOpen} title="补触发已合并 MR" width={580} onClose={() => setMrDrawerOpen(false)} destroyOnHidden>
      <MrTriggerDrawerContent token={token} repositories={repositories.data ?? []} disabled={batchPending || !repositories.isSuccess} />
    </Drawer>}
  </div>;
}
