/** @description 评审任务页的 MR 补触发与按合并时间补审入口；Worker 负责确认合并状态和生成任务。 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Tabs } from "antd";
import { GitPullRequest, Search } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";

import { enqueueMrBackfill, listMrBackfills } from "../api/events";
import type { MrBackfill } from "../api/events";
import { enqueueMergedMrs } from "../api/tasks";
import type { Repository } from "../api/types";
import { ListExcerpt, ListTime } from "../ui/ListControls";
import { ListTable } from "../ui/ListTable";
import { QueryState } from "../ui/QueryState";
import { SelectField } from "../ui/SelectField";

interface MrTriggerProps {
  /** 内存中的管理口令。 */
  token: string;
  /** 管理员可选择的仓库，禁用仓库不会参与补触发。 */
  repositories: Repository[];
}

function localDateTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function toUtc(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("请选择有效的起止时间");
  return date.toISOString();
}

/** 按仓库和 MR IID 补建漏失的合并事件，由 Worker 复核后生成评审任务。 */
export function MrBatchEnqueue({ token, repositories }: MrTriggerProps) {
  const [repository, setRepository] = useState("");
  const [mrIids, setMrIids] = useState("");
  const client = useQueryClient();
  const enabledRepositories = repositories.filter((item) => Boolean(item.enabled));
  const enqueue = useMutation({
    mutationFn: () => enqueueMergedMrs(token, repository, mrIids.split(/[\s,，]+/).filter(Boolean).map(Number)),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["jobs"] }),
  });

  return <section className="task-command-bar" aria-labelledby="batch-enqueue-title"><h2 id="batch-enqueue-title">按 MR 编号补触发</h2><form onSubmit={(event) => { event.preventDefault(); enqueue.mutate(); }}>
    <SelectField label="仓库" value={repository} onValueChange={setRepository} placeholder="选择仓库" required options={enabledRepositories.map((item) => ({ value: String(item.id), label: item.name }))} />
    <label>MR IID<input value={mrIids} onChange={(event) => setMrIids(event.target.value)} placeholder="7, 8, 9" required /></label>
    <button className="button button-secondary" disabled={enqueue.isPending || !repository}><GitPullRequest size={16} />补触发 MR</button>
  </form>{enqueue.error && <p className="form-error" role="alert">{enqueue.error.message}</p>}{enqueue.data && <ul aria-live="polite">{enqueue.data.map((item) => <li key={item.id}>MR !{item.id}：{item.status === "queued" ? "已加入队列" : "重复或无法补触发"}</li>)}</ul>}</section>;
}

/** 按合并时间范围提交补审扫描申请；实际 GitLab 扫描与事件创建由 Worker 异步执行。 */
function MrTimeBackfill({ token, repositories }: MrTriggerProps) {
  const [repositoryId, setRepositoryId] = useState(repositories[0] ? String(repositories[0].id) : "");
  const [since, setSince] = useState(() => localDateTime(new Date(Date.now() - 7 * 86400000)));
  const [until, setUntil] = useState(() => localDateTime(new Date()));
  const [localError, setLocalError] = useState("");
  const client = useQueryClient();
  const history = useQuery({
    queryKey: ["mr-backfills"],
    queryFn: ({ signal }) => listMrBackfills(token, signal),
    refetchInterval: (current) => current.state.data?.some((item) => ["queued", "running"].includes(item.status)) ? 5000 : 30000,
  });
  const create = useMutation({
    mutationFn: () => {
      const start = toUtc(since);
      const end = toUtc(until);
      if (new Date(end).getTime() <= new Date(start).getTime()) {
        throw new Error("结束时间必须晚于起始时间");
      }
      if (new Date(end).getTime() - new Date(start).getTime() > 31 * 86400000) {
        throw new Error("单次补审范围不能超过 31 天");
      }
      return enqueueMrBackfill(token, Number(repositoryId), start, end);
    },
    onSuccess: () => {
      setLocalError("");
      void client.invalidateQueries({ queryKey: ["mr-backfills"] });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError("");
    if (!repositoryId) {
      setLocalError("请先选择一个已接入项目");
      return;
    }
    try {
      const start = toUtc(since);
      const end = toUtc(until);
      const duration = new Date(end).getTime() - new Date(start).getTime();
      if (duration <= 0) throw new Error("结束时间必须晚于起始时间");
      if (duration > 31 * 86400000) throw new Error("单次补审范围不能超过 31 天");
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : "请选择有效的起止时间");
      return;
    }
    const repository = repositories.find((item) => String(item.id) === repositoryId);
    if (!window.confirm(`为“${repository?.name ?? "所选项目"}”扫描 ${since} 至 ${until} 的已合并 MR？Worker 会在后台逐个核对并创建事件。`)) return;
    create.mutate();
  }

  const labels: Record<MrBackfill["status"], string> = {
    queued: "排队中", running: "扫描中", done: "扫描完成", failed: "失败",
  };

  return <div className="mr-backfill-stack">
    <section className="section event-backfill-card">
      <div className="section-head"><h3>按合并时间补审 MR</h3><span>每次最多 31 天</span></div>
      <p className="form-note">系统会在后台扫描指定项目的已合并 MR 并创建事件；扫描完成不代表对应评审任务已完成。</p>
      <form className="mr-backfill-drawer-form" onSubmit={submit}>
        <fieldset className="configuration-fields" disabled={create.isPending}>
          <SelectField label="项目" value={repositoryId} onValueChange={setRepositoryId}
            options={repositories.map((item) => ({ value: String(item.id), label: item.name }))}
            placeholder="选择项目" required disabled={create.isPending || !repositories.length} />
          <label>起始时间<Input type="datetime-local" value={since} onChange={(event) => setSince(event.target.value)} required /></label>
          <label>结束时间<Input type="datetime-local" value={until} onChange={(event) => setUntil(event.target.value)} required /></label>
          <Button type="primary" htmlType="submit" disabled={create.isPending || !repositories.length} icon={<Search size={15} />}>{create.isPending ? "提交中…" : "创建补审申请"}</Button>
        </fieldset>
      </form>
      {(localError || create.error) && <p className="form-error" role="alert">{localError || create.error?.message}</p>}
      {create.data && <p className="form-success" role="status">补审申请 #{create.data.id} 已排队；扫描完成后可在事件与任务列表查看。</p>}
    </section>
    <section className="section">
      <div className="section-head"><h3>最近补审申请</h3><span>{history.data?.length ?? "—"} 条</span></div>
      <QueryState loading={history.isLoading} error={history.error} onRetry={() => void history.refetch()} />
      {history.data && <ListTable rowKey="id" size="small" dataSource={history.data} pagination={{ pageSize: 5, showSizeChanger: false, hideOnSinglePage: true }} scroll={{ x: 480 }} locale={{ emptyText: "还没有补审申请" }} columns={[
        { title: "项目 / 申请", key: "source", render: (_, item) => <>{item.repository_name}<span className="list-secondary">#{item.id} · <ListTime value={item.created_at} /></span></> },
        { title: "扫描 / 入队", key: "counts", width: 110, render: (_, item) => `${item.scanned} / ${item.enqueued}` },
        { title: "状态", key: "status", width: 84, render: (_, item) => labels[item.status] },
        { title: "诊断", key: "error", render: (_, item) => <ListExcerpt text={item.error} /> },
      ]} />}
    </section>
  </div>;
}

/** 统一收纳按 MR 编号与按合并时间范围两套补审入口。 */
export function MrTriggerDrawerContent({ token, repositories, disabled }: MrTriggerProps & {
  /** 批量操作或仓库列表未就绪时冻结表单。 */ disabled: boolean;
}) {
  return <Tabs size="small" items={[
    {
      key: "by-iid",
      label: "按 MR 编号",
      children: <fieldset className="configuration-fields" disabled={disabled}><MrBatchEnqueue token={token} repositories={repositories} /></fieldset>,
    },
    {
      key: "by-range",
      label: "按时间范围",
      children: <fieldset className="configuration-fields" disabled={disabled}><MrTimeBackfill key={repositories.map((item) => item.id).join(",")} token={token} repositories={repositories} /></fieldset>,
    },
  ]} />;
}
