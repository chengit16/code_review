/** @description 展示在线 Worker 节点或单协调器执行槽与心跳；不从心跳推断任务完成或授予抢占。 */
import { Tag } from "antd";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { formatTime } from "../ui/format";
import type { SchedulerSnapshot } from "../api/reviewExecution";

const lanes: Record<string, string> = { model: "模型评审", ingress: "事件与 Git 准备", delivery: "通知与行内发布" };
const tasks: Record<string, string> = { review: "合并后评审", review_recovery: "失败子集补审", recovery_notification: "补审补充通知", premerge: "合并前审查", model_check: "模型诊断", event: "事件展开", backfill: "补审扫描", git_check: "Git/GitLab 诊断", rule_preview: "规则预览", notification: "飞书通知", publication: "行内发布", feishu_check: "飞书诊断" };
const states: Record<string, string> = { idle: "空闲", running: "执行中", stopped: "已停止", interrupted: "执行中断" };

/** 优先展示多 Worker 节点心跳，兼容旧版单协调器执行槽；历史缺失与心跳过期不伪装健康。 */
export function WorkerExecution({ snapshot, infrastructure }: {
  /** 旧版 API 可能不提供执行槽或节点列表。 */ snapshot?: SchedulerSnapshot;
  /** 可选基础设施状态摘要条。 */ infrastructure?: ReactNode;
}) {
  const nodes = snapshot?.worker_nodes ?? [];
  const aliveCount = nodes.filter((node) => node.alive).length;
  return <section className="section execution-panel">
    <div className="section-head">
      <h2>{nodes.length > 0 ? "Worker 节点与执行状态" : "Worker 调度与执行槽"}</h2>
      {nodes.length > 0 && <span className="operations-caption">在线 {aliveCount} / {nodes.length}{snapshot?.recovery_policy === "multi_worker_lease_fence" ? " · 多 Worker 租约调度" : ""}</span>}
    </div>
    {snapshot && (snapshot.draining || (snapshot.applied_version != null && snapshot.applied_version !== snapshot.config_version)) && <p className="attention-note">{snapshot.draining ? "正在排空，等待在途任务自然结束" : "新并发上限待 Worker 应用"}</p>}
    {nodes.length > 0 ? <div className="worker-nodes-grid">{nodes.map((node) => {
      const leases = snapshot?.active_leases?.filter((lease) => lease.owner_worker_id === node.worker_id);
      return <article key={node.worker_id} className="worker-node-card">
      <div className="worker-node-head">
        <span className="worker-node-name"><i className={node.alive ? "is-alive" : "is-stale"} aria-hidden="true" />{node.worker_id}</span>
        <Tag color={node.alive ? "green" : "orange"}>{node.alive ? (leases ? leases.length > 0 ? "在线 · 执行中" : "在线 · 空闲" : "在线") : "心跳过期"}</Tag>
      </div>
      <div className="worker-node-meta">
        <span>主机 <code className="mono">{node.host_label}</code></span>
        <span>PID <code className="mono">{node.pid}</code></span>
        <span>心跳 {Math.max(0, Math.round(node.heartbeat_age_seconds))} 秒前</span>
      </div>
      {Boolean(leases?.length) && <ul className="worker-lease-list">{leases?.map((lease) => <li key={lease.task_kind + lease.task_id}>
        {lease.task_kind === "review" ? <Link to={`/jobs/${lease.task_id}#job-execution`}>评审任务 #{lease.task_id} · 查看阶段</Link> : `${tasks[lease.task_kind] ?? "任务"} #${lease.task_id}`}
        {lease.remaining_seconds === 0 && <Tag color="orange">租约待核对</Tag>}
      </li>)}</ul>}
    </article>;
    })}</div>
      : !snapshot?.slots.length ? <p className="coverage-note">暂无执行槽心跳记录</p>
        : <div className="execution-grid">{snapshot.slots.map((slot) => <article key={slot.slot_id ?? slot.lane}><h3>{lanes[slot.lane] ?? slot.lane}{slot.lane === "model" ? ` #${slot.slot_index ?? 1}` : ""}</h3><p>{states[slot.state] ?? slot.state}{slot.state === "running" ? ` · ${tasks[slot.task_kind ?? ""] ?? "任务"} #${slot.task_id}` : ""}{slot.lane === "model" && (slot.slot_index ?? 1) > (snapshot.applied_concurrency ?? snapshot.model_task_concurrency) ? " · 超出上限，不再领取" : ""}</p><p>心跳 {formatTime(slot.heartbeat_at)}</p>{!["stopped", "interrupted"].includes(slot.state) && slot.heartbeat_age_seconds > 15 && <p className="attention-note">心跳过期（在途任务不会被重复领取）</p>}</article>)}</div>}
    {infrastructure}
  </section>;
}
