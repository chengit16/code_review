/** @description 展示单协调器多执行槽与心跳；不从心跳推断任务完成或授予抢占。 */
import { formatTime } from "../ui/format";
import type { SchedulerSnapshot } from "../api/reviewExecution";

const lanes: Record<string, string> = { model: "模型评审", ingress: "事件与 Git 准备", delivery: "通知与行内发布" };
const tasks: Record<string, string> = { review: "合并后评审", review_recovery: "失败子集补审", recovery_notification: "补审补充通知", premerge: "合并前审查", model_check: "模型诊断", event: "事件展开", backfill: "补审扫描", git_check: "Git/GitLab 诊断", rule_preview: "规则预览", notification: "飞书通知", publication: "行内发布", feishu_check: "飞书诊断" };
const states: Record<string, string> = { idle: "空闲", running: "执行中", stopped: "已停止", interrupted: "执行中断" };

/** 仅展示持久化事实；历史缺失和心跳过期不能显示成健康或自动抢占。 */
export function WorkerExecution({ snapshot }: { /** 旧版 API 可能不提供执行槽。 */ snapshot?: SchedulerSnapshot }) {
  return <section className="section execution-panel"><div className="section-head"><h2>Worker 调度与执行槽</h2></div>
    {snapshot && (snapshot.draining || (snapshot.applied_version != null && snapshot.applied_version !== snapshot.config_version)) && <p className="attention-note">{snapshot.draining ? "正在排空，等待在途任务自然结束" : "新并发上限待 Worker 应用"}</p>}
    {!snapshot?.slots.length ? <p className="coverage-note">暂无执行槽心跳记录</p> : <div className="execution-grid">{snapshot.slots.map((slot) => <article key={slot.slot_id ?? slot.lane}><h3>{lanes[slot.lane] ?? slot.lane}{slot.lane === "model" ? ` #${slot.slot_index ?? 1}` : ""}</h3><p>{states[slot.state] ?? slot.state}{slot.state === "running" ? ` · ${tasks[slot.task_kind ?? ""] ?? "任务"} #${slot.task_id}` : ""}{slot.lane === "model" && (slot.slot_index ?? 1) > (snapshot.applied_concurrency ?? snapshot.model_task_concurrency) ? " · 超出上限，不再领取" : ""}</p><p>心跳 {formatTime(slot.heartbeat_at)}</p>{!["stopped", "interrupted"].includes(slot.state) && slot.heartbeat_age_seconds > 15 && <p className="attention-note">心跳过期（在途任务不会被重复领取）</p>}</article>)}</div>}
  </section>;
}
