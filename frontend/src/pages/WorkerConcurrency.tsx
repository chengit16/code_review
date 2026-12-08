/** @description 管理员调整单 Worker 模型任务总容量；草稿与轮询分离，冲突不自动重放。 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Collapse, Input } from "antd";
import { useState } from "react";

import { ApiError } from "../api/client";
import { getWorkerSchedulerConfig, saveWorkerSchedulerConfig } from "../api/workerScheduler";
import type { WorkerSchedulerConfig } from "../api/workerScheduler";
import type { SchedulerSnapshot } from "../api/reviewExecution";
import { QueryState } from "../ui/QueryState";

/** 在开始编辑时冻结版本，刷新只更新服务端事实，不覆盖未保存输入。 */
export function WorkerConcurrency({ token, active = true, execution }: {
  /** 内存管理会话。 */ token: string;
  /** 隐藏视图保留草稿但停止后台读取。 */ active?: boolean;
  /** 独立轮询的调度快照，不与配置读取假装同一事务。 */ execution?: SchedulerSnapshot;
}) {
  const client = useQueryClient();
  const config = useQuery({ queryKey: ["worker-scheduler-config"], enabled: active, queryFn: ({ signal }) => getWorkerSchedulerConfig(token, signal), refetchInterval: active ? 10000 : false });
  const [draft, setDraft] = useState<{ value: string; version: number } | null>(null);
  const save = useMutation({ retry: false, mutationFn: (payload: WorkerSchedulerConfig) => saveWorkerSchedulerConfig(token, payload), onSuccess: (result) => {
    setDraft(null);
    client.setQueryData(["worker-scheduler-config"], result);
    void client.invalidateQueries({ queryKey: ["operations"] });
  } });
  const value = draft?.value ?? String(config.data?.model_task_concurrency ?? "");
  const number = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(number) && number >= 1 && number <= 10;
  const conflict = save.error instanceof ApiError && save.error.status === 409;
  return <div className="coverage-note">
    {execution?.draining && <p className="attention-note">正在排空，等待在途任务自然结束。</p>}
    {config.data && execution?.applied_version != null && config.data.version !== execution.applied_version && <p className="attention-note">新并发上限等待 Worker 生效。</p>}
    <QueryState loading={config.isLoading} error={config.error} />
    {config.data && <form className="operations-concurrency-form" onSubmit={(event) => {
      event.preventDefault();
      if (valid && draft && !save.isPending && !conflict) save.mutate({ model_task_concurrency: number, version: draft.version });
    }}>
      <label htmlFor="worker-capacity">模型任务并发上限（1～10）</label>
      <div className="operations-concurrency-row">
        <Input id="worker-capacity" type="number" min={1} max={10} step={1} value={value} disabled={save.isPending} onChange={(event) => {
          if (!config.data) return;
          setDraft({ value: event.target.value, version: draft?.version ?? config.data.version });
          if (!conflict) save.reset();
        }} />
        <Button type="primary" htmlType="submit" aria-label="保存并发上限" loading={save.isPending} disabled={!draft || !valid || save.isPending || conflict}>保存上限</Button>
      </div>
      {draft && <div className="operations-draft-row">
        <span>当前生效 {config.data.model_task_concurrency} · 有未保存草稿</span>
        <Button size="small" disabled={save.isPending} onClick={() => { setDraft(null); save.reset(); void config.refetch(); }}>放弃草稿并刷新</Button>
      </div>}
    </form>}
    {save.isSuccess && <p role="status">并发上限已保存，将在下一轮调度生效。</p>}
    {save.error && <p className="form-error" role="alert">{save.error.message}</p>}
    <p>同仓库任务串行，不同仓库可并行；调低上限会等待在途任务自然结束。</p>
    <Collapse size="small" ghost items={[{ key: "capacity-help", label: "并发与费用说明", children: <p>调高上限可同时执行更多不同仓库的任务并增加模型调用费用；单任务内部文件并发由进程配置单独控制，建议逐步调高并观察限流与超时。</p> }]} />
  </div>;
}
