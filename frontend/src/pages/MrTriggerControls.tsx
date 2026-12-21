/** @description 评审任务页的 MR 补触发与按合并时间补审入口；Worker 负责确认合并状态和生成任务。 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Select, Tabs } from "antd";
import { GitPullRequest, Search } from "lucide-react";
import { useId, useState } from "react";
import { createPortal } from "react-dom";
import type { FormEvent } from "react";

import { enqueueMrBackfill, listMrBackfills } from "../api/events";
import type { MrBackfill } from "../api/events";
import { enqueueMergedMrs } from "../api/tasks";
import type { Repository } from "../api/types";
import { ListExcerpt, ListTime } from "../ui/ListControls";
import { ListTable } from "../ui/ListTable";
import { QueryState } from "../ui/QueryState";

interface MrTriggerProps {
  /** 内存中的管理口令。 */
  token: string;
  /** 管理员可选择的仓库，禁用仓库不会参与补触发。 */
  repositories: Repository[];
}

interface MrDrawerForm {
  /** 唯一表单 ID，使固定页脚可提交当前页签。 */ formId: string;
  /** 仅活动页签可写入抽屉页脚。 */ footer: HTMLElement | null;
  /** 关闭抽屉，不提交表单。 */ onCancel: () => void;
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
export function MrBatchEnqueue({ token, repositories, disabled = false, formId, footer, onCancel }: MrTriggerProps & MrDrawerForm & { disabled?: boolean }) {
  const [repository, setRepository] = useState("");
  const [mrIids, setMrIids] = useState("");
  const client = useQueryClient();
  const enabledRepositories = repositories.filter((item) => Boolean(item.enabled));
  const ids = mrIids.trim().split(/[\s,，]+/).filter(Boolean).map(Number);
  const valid = ids.length > 0 && ids.every((id) => Number.isSafeInteger(id) && id > 0);
  const enqueue = useMutation({
    mutationFn: () => enqueueMergedMrs(token, repository, ids),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["jobs"] }),
  });

  return <section className="mr-number-form"><form id={formId} onSubmit={(event) => { event.preventDefault(); if (!disabled && !enqueue.isPending && repository && valid) enqueue.mutate(); }}>
    <label>仓库<Select virtual={false} aria-label="仓库" value={repository || undefined} onChange={setRepository} placeholder="选择仓库" disabled={disabled || enqueue.isPending} options={enabledRepositories.map((item) => ({ value: String(item.id), label: item.name }))} /></label>
    <label>MR 编号<Input value={mrIids} onChange={(event) => setMrIids(event.target.value)} placeholder="7, 8, 9" disabled={disabled || enqueue.isPending} required /></label>
    <p className="form-note">可输入多个正整数编号，以逗号或空格分隔。</p>
  </form>{footer && createPortal(<><Button onClick={onCancel} disabled={enqueue.isPending}>取消</Button><Button type="primary" htmlType="submit" form={formId} icon={<GitPullRequest size={16} />} loading={enqueue.isPending} disabled={disabled || !repository || !valid}>补触发 MR</Button></>, footer)}{enqueue.error && <p className="form-error" role="alert">{enqueue.error.message}</p>}{enqueue.data && <ul aria-live="polite">{enqueue.data.map((item) => <li key={item.id}>MR !{item.id}：{item.status === "queued" ? "已加入队列" : "重复或无法补触发"}</li>)}</ul>}</section>;
}

/** 按合并时间范围提交补审扫描申请；实际 GitLab 扫描与事件创建由 Worker 异步执行。 */
function MrTimeBackfill({ token, repositories, disabled = false, formId, footer, onCancel }: MrTriggerProps & MrDrawerForm & { disabled?: boolean }) {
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
    if (disabled || create.isPending) return;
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
      <form id={formId} className="mr-backfill-drawer-form" onSubmit={submit}>
        <fieldset className="configuration-fields" disabled={disabled || create.isPending}>
          <label>项目<Select virtual={false} aria-label="项目" value={repositoryId || undefined} onChange={setRepositoryId}
            options={repositories.map((item) => ({ value: String(item.id), label: item.name }))}
            placeholder="选择项目" disabled={disabled || create.isPending || !repositories.length} /></label>
          <label>起始时间<Input type="datetime-local" value={since} onChange={(event) => setSince(event.target.value)} required /></label>
          <label>结束时间<Input type="datetime-local" value={until} onChange={(event) => setUntil(event.target.value)} required /></label>
        </fieldset>
      </form>{footer && createPortal(<><Button onClick={onCancel} disabled={create.isPending}>取消</Button><Button type="primary" htmlType="submit" form={formId} disabled={disabled || create.isPending || !repositories.length || !repositoryId} icon={<Search size={15} />}>{create.isPending ? "提交中…" : "创建补审申请"}</Button></>, footer)}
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
export function MrTriggerDrawerContent({ token, repositories, disabled, canTriggerByNumber, onCancel }: MrTriggerProps & {
  /** 批量操作或仓库列表未就绪时冻结表单。 */ disabled: boolean;
  /** 按编号创建事件是管理员操作。 */ canTriggerByNumber: boolean;
  /** 关闭抽屉。 */ onCancel: () => void;
}) {
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const [active, setActive] = useState(canTriggerByNumber ? "by-iid" : "by-range");
  const formId = useId();
  return <div className="mr-trigger-drawer-layout"><Tabs size="small" activeKey={active} onChange={setActive} items={[
    ...(canTriggerByNumber ? [{
      key: "by-iid",
      label: "按 MR 编号",
      children: <fieldset className="configuration-fields" disabled={disabled}><MrBatchEnqueue token={token} repositories={repositories} disabled={disabled} formId={formId + "-number"} footer={active === "by-iid" ? footer : null} onCancel={onCancel} /></fieldset>,
    }] : []),
    {
      key: "by-range",
      label: "按时间范围",
      children: <fieldset className="configuration-fields" disabled={disabled}><MrTimeBackfill key={repositories.map((item) => item.id).join(",")} token={token} repositories={repositories} disabled={disabled} formId={formId + "-range"} footer={active === "by-range" ? footer : null} onCancel={onCancel} /></fieldset>,
    },
  ]} /><div className="mr-trigger-drawer-footer" ref={setFooter} /></div>;
}
