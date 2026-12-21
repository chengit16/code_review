/** @description GitLab 合并事件检索与异常重试入口；MR 补审已统一收敛至评审任务页。 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Button, Card, Drawer, Input } from "antd";
import type { TableColumnsType } from "antd";
import { RefreshCw, Search } from "lucide-react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";

import { apiRequest } from "../api/client";
import { retryEvent, searchEvents } from "../api/events";
import type { Repository } from "../api/types";
import type { MergeEvent } from "../api/types";
import { IconAction } from "../ui/IconAction";
import { ListSelect as SelectField, ListStatusNav, ListTime, ListConditions } from "../ui/ListControls";
import { ListTable } from "../ui/ListTable";
import { ListDateRange } from "../ui/ListDateRange";
import { localDateInput } from "../ui/listDates";
import { ReviewNavigation } from "./ReviewNavigation";
import { PageHeader } from "../ui/PageHeader";
import { Pagination } from "../ui/Pagination";
import { QueryState } from "../ui/QueryState";
import { RouteButton } from "../ui/RouteButton";
import { Status } from "../ui/Status";

function toUtc(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("请选择有效的起止时间");
  return date.toISOString();
}

/** URL 保存筛选和分页；只读用户可查询，异常恢复入口仅管理员可用。 */
export function EventCenterPage({ token, canEdit }: {
  /** 内存中的管理口令或会话。 */ token: string;
  /** 只控制写操作界面，服务端仍负责角色授权。 */ canEdit: boolean;
}) {
  const location = useLocation();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const { modal } = App.useApp();
  const [message, setMessage] = useState("");
  const [repositoryFilter, setRepositoryFilter] = useState(params.get("repository_id") ?? "all");
  const [statusFilter, setStatusFilter] = useState(params.get("status") ?? "all");
  const [filterError, setFilterError] = useState("");
  const [dates, setDates] = useState({ since: params.get("since") ?? "", until: params.get("until") ?? "" });
  useEffect(() => {
    setRepositoryFilter(params.get("repository_id") ?? "all");
    setStatusFilter(params.get("status") ?? "all");
    setDates({ since: params.get("since") ?? "", until: params.get("until") ?? "" });
  }, [params]);
  const repositories = useQuery({ queryKey: ["repositories"], queryFn: () => apiRequest<Repository[]>(token, "/api/repositories") });
  const events = useQuery({ queryKey: ["event-search", params.toString()], queryFn: ({ signal }) => searchEvents(token, params, signal),
    refetchInterval: (current) => current.state.data?.items.some((item) => ["queued", "running"].includes(item.status)) ? 5000 : 30000 });
  const retry = useMutation({ mutationFn: (id: number) => retryEvent(token, id), onSuccess: (_, id) => {
    setMessage(`事件 #${id} 已重新排队`);
    void client.invalidateQueries({ queryKey: ["event-search"] });
    void client.invalidateQueries({ queryKey: ["overview"] });
  } });
  const fullReview = useMutation({ mutationFn: (id: number) => apiRequest(token, `/api/events/${id}/full-review`, { method: "POST" }), onSuccess: () => { void client.invalidateQueries({ queryKey: ["event-search"] }); } });
  const items = events.data?.items ?? [];
  const columns: TableColumnsType<MergeEvent> = [
    { title: "项目 / MR", key: "source", width: 170, render: (_: unknown, item) => <>{item.repository_name ?? `项目 #${item.repository_id}`}<small className="table-sub">{item.mr_iid > 0 ? `MR !${item.mr_iid}` : "默认分支 Push"} · 事件 #{item.id}</small></> },
    { title: "提交范围", key: "sha", width: 120, render: (_: unknown, item) => <span className="mono">{item.mr_iid < 0 ? `${item.squash_sha?.slice(0, 8) ?? "?"}…${item.merge_sha?.slice(0, 8) ?? "?"}` : item.merge_sha?.slice(0, 12) ?? "待 Worker 核验"}</span> },
    { title: "状态", key: "status", width: 118, render: (_: unknown, item) => <><Status value={item.status} /><small className="table-sub">尝试 {item.attempts} 次</small></> },
    { title: "关联任务", key: "job", width: 132, render: (_: unknown, item) => item.latest_job_id ? <><Link to={`/jobs?event_id=${item.id}`} title={`查看事件 #${item.id} 关联任务`}>{item.job_count ?? "—"} 个任务</Link><small className="list-secondary"><Link to={`/jobs/${item.latest_job_id}`} state={{ reviewBack: location.pathname + location.search }}>最新任务 #{item.latest_job_id}</Link></small></> : `${item.job_count ?? 0} 个任务` },
    { title: "接收时间", dataIndex: "created_at", key: "created_at", width: 148, render: (value: string) => <ListTime value={value} /> },
    { title: "诊断与操作", key: "action", width: 182, render: (_, item) => <div className="event-row-actions">
      <Button type="link" size="small" onClick={() => setSelectedId(item.id)}>查看详情</Button>
      {canEdit && item.status === "needs_attention" ? <><Button type="text" size="small" aria-label={`重试事件 ${item.id}`} disabled={retry.isPending} onClick={() => { modal.confirm({ title: `重试事件 #${item.id}`, content: "Worker 会重新向 GitLab 核对 MR 和提交范围；排队成功不代表评审完成。", onOk: () => retry.mutateAsync(item.id) }); }}>重试</Button><Button danger type="text" size="small" disabled={fullReview.isPending} onClick={() => modal.confirm({ title: `完整重审事件 #${item.id}？`, content: "会按完整事件范围重新评审，可能重复覆盖部分已审代码并产生模型费用。请先核对提交范围。", onOk: () => fullReview.mutateAsync(item.id) })}>完整重审</Button></> : null}
    </div> },
  ];

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    const actionable = params.get("actionable_only");
    if (actionable) next.set("actionable_only", actionable);
    const pageSize = params.get("page_size");
    if (pageSize) next.set("page_size", pageSize);
    for (const key of ["repository_id", "status", "mr_iid"]) {
      const value = values.get(key);
      if (typeof value !== "string" || !value || value === "all") continue;
      try {
        next.set(key, key === "since" || key === "until" ? toUtc(value) : value.trim());
      } catch (error) {
        setFilterError(error instanceof Error ? error.message : "筛选时间无效");
        return;
      }
    }
    if (dates.since && dates.until && dates.since > dates.until) { setFilterError("接收日期起始不能晚于结束"); return; }
    if (dates.since) next.set("since", dates.since);
    if (dates.until) next.set("until", dates.until);
    setFilterError("");
    setMessage("");
    setParams(next);
  }

  function changePage(page: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(page));
    setParams(next);
  }

  const selected = items.find((item) => item.id === selectedId);
  return <div className="page event-center-page">
    <PageHeader title="合并事件" inlineActions actions={
      <div className="row-actions">
        {canEdit && <RouteButton to="/jobs">去任务页补审 MR</RouteButton>}
        <IconAction label="刷新事件" icon={<RefreshCw size={16} />} loading={events.isFetching || repositories.isFetching} onClick={() => { void events.refetch(); void repositories.refetch(); }} />
      </div>
    } />
    <ReviewNavigation />
    <Card className="event-inbox-card list-surface" size="small">
    <ListStatusNav value={params.get("status") ?? "all"} labels={{ all: "全部", queued: "排队中", running: "处理中", done: "已处理", needs_attention: "需要处理" }} counts={events.error ? undefined : events.data?.status_counts} disabled={retry.isPending} onChange={(value) => { const next = new URLSearchParams(params); if (value === "all") next.delete("status"); else next.set("status", value); next.delete("page"); setParams(next); }} />
    <form className="list-toolbar" key={params.toString()} onSubmit={applyFilters}>
      <SelectField label="项目" name="repository_id" value={repositoryFilter}
        onValueChange={setRepositoryFilter}
        options={[{ value: "all", label: "全部项目" }, ...(repositories.data ?? []).map((item) => ({ value: String(item.id), label: item.name }))]} />
      <input type="hidden" name="status" value={statusFilter} />
      <Input aria-label="MR IID" name="mr_iid" type="number" min="1" defaultValue={params.get("mr_iid") ?? ""} placeholder="MR IID" />
      <ListDateRange label="接收日期" {...dates} onChange={setDates} />
      <div className="filter-actions"><Button type="primary" htmlType="submit"><Search size={16} />查询</Button><Link className="button button-secondary" to="/events">清空</Link></div>
    </form>
    {filterError && <p className="form-error" role="alert">{filterError}</p>}
    {message && <p className="form-success" role="status">{message}</p>}
    {(retry.error || fullReview.error || repositories.error) && <p className="form-error" role="alert">{retry.error?.message || fullReview.error?.message || repositories.error?.message}</p>}
    <ListConditions items={[{ key: "actionable_only", label: "范围", value: params.get("actionable_only") === "true" ? "当前启用范围" : "" }, { key: "repository_id", label: "项目", value: params.get("repository_id") ?? "" }, { key: "mr_iid", label: "MR", value: params.get("mr_iid") ?? "" }, { key: "since", label: "接收日期从", value: localDateInput(params.get("since")) }, { key: "until", label: "接收日期至", value: localDateInput(params.get("until")) }]} onClear={(key) => { const next = new URLSearchParams(params); next.delete(key); next.delete("page"); setParams(next); }} />
      <QueryState loading={events.isLoading} error={events.error} onRetry={() => void events.refetch()} />
      {events.data && <ListTable rowKey="id" size="middle" columns={columns} dataSource={items} loading={events.isFetching} locale={{ emptyText: events.error ? "无法读取事件" : "当前条件下没有事件；可清除筛选，或在评审任务页使用「补触发 MR」。" }} scroll={{ x: 850 }} pagination={false} />}
      <div className="event-pagination"><Pagination label="事件分页" total={events.error ? undefined : events.data?.total} page={events.data?.page ?? Number(params.get("page") || 1)}
        pageSize={events.data?.page_size ?? Number(params.get("page_size") || 25)} disabled={events.isFetching || Boolean(events.error)}
        onPage={changePage} onPageSize={(size) => { const next = new URLSearchParams(params); next.set("page_size", String(size)); next.delete("page"); setParams(next); }} /></div>
    </Card>
    <Drawer open={Boolean(selected)} title={`事件 #${selected?.id ?? ""}`} onClose={() => setSelectedId(null)} destroyOnHidden>
      {selected && <div className="event-evidence">
        <div className="section-head"><h2>{selected.repository_name ?? `项目 #${selected.repository_id}`}</h2><Status value={selected.status} /></div>
        <dl>
          <div><dt>关联请求</dt><dd>{selected.mr_iid > 0 ? `MR !${selected.mr_iid}` : "目标分支 Push"}</dd></div>
          <div><dt>接收时间</dt><dd><ListTime value={selected.created_at} /></dd></div>
          <div><dt>处理尝试</dt><dd>{selected.attempts} 次</dd></div>
          <div><dt>最近任务</dt><dd>{selected.latest_job_id ? <Link to={`/jobs/${selected.latest_job_id}`} state={{ reviewBack: location.pathname + location.search }}>任务 #{selected.latest_job_id}</Link> : "尚无任务"}</dd></div>
          <div><dt>诊断记录</dt><dd className="prewrap">{selected.error || "无诊断记录"}</dd></div>
        </dl>
      </div>}
    </Drawer>
  </div>;
}
