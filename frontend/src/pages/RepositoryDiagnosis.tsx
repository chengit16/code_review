/** @description 项目接入诊断：组合已保存配置、验证结果与事件事实；打开页面不触发外部测试。 */
import { useQuery } from "@tanstack/react-query";
import { Tag } from "antd";
import { AlertTriangle } from "lucide-react";
import { Link } from "react-router-dom";

import { apiRequest } from "../api/client";
import type { ModelConfiguration, NotificationTarget, Repository } from "../api/types";
import { ConnectionChecks } from "../ui/ConnectionChecks";
import { QueryState } from "../ui/QueryState";
import { formatTime } from "../ui/format";

interface Readiness { repository_id: number; status: string; git: string; gitlab: string }
interface EventRecord { id: number; mr_iid: number; status: string; error: string | null; job_count: number; latest_job_id: number | null; created_at: string }
const eventLabels: Record<string, string> = { queued: "等待 Worker", processing: "处理中", done: "处理结束", needs_attention: "需要核查" };

/** 只展示当前已保存配置，草稿需先保存；各测试按钮由用户主动触发，服务端负责授权。 */
export function RepositoryDiagnosis({ token, repository, targets }: {
  /** 内存凭据。 */ token: string;
  /** 已保存项目，不含 Token。 */ repository: Repository;
  /** 已加载的通知目标，仅用于解释关联状态。 */ targets: NotificationTarget[];
}) {
  const readiness = useQuery({ queryKey: ["repository-readiness"], queryFn: () => apiRequest<Readiness[]>(token, "/api/repository-readiness"), refetchInterval: 10000 });
  const models = useQuery({ queryKey: ["model-profiles"], queryFn: () => apiRequest<ModelConfiguration[]>(token, "/api/model-profiles") });
  const limits = useQuery({ queryKey: ["project-limits", repository.id], queryFn: () => apiRequest<{ model_profile_id: number | null }>(token, `/api/repositories/${repository.id}/limits`) });
  const events = useQuery({ queryKey: ["repository-events", repository.id], queryFn: ({ signal }) => apiRequest<{ items: EventRecord[]; total: number }>(token, `/api/event-search?repository_id=${repository.id}&page_size=5`, { signal }), refetchInterval: 15000 });
  const state = readiness.data?.find((item) => item.repository_id === repository.id);
  const model = limits.data?.model_profile_id ? models.data?.find((item) => item.id === limits.data?.model_profile_id) : models.data?.find((item) => item.enabled);
  const target = targets.find((item) => item.id === repository.feishu_target_id);
  const error = readiness.error || models.error || limits.error || events.error;
  const branches = repository.target_branches ?? [repository.target_branch];
  const eventCount = events.data?.items.length ?? 0;
  return <div className="repository-diagnosis">
    <QueryState loading={readiness.isLoading || models.isLoading || limits.isLoading || events.isLoading} error={error} onRetry={() => { void readiness.refetch(); void models.refetch(); void limits.refetch(); void events.refetch(); }} />
    <section className="diagnosis-overview-grid" aria-label="接入配置概览">
      <div className="diagnosis-overview-card">
        <div className="diagnosis-overview-top">
          <span className="diagnosis-overview-label">事件接收与目标分支</span>
          <div className="repository-branch-tags">{branches.map((branch) => <Tag key={branch} className="mono">{branch}</Tag>)}</div>
        </div>
        <div className="diagnosis-overview-value">
          <strong>{repository.enabled ? "已启用" : "已暂停"}</strong>
          <span className="diagnosis-overview-sub">· 合并前 MR {repository.premerge_enabled ? "开启" : "关闭"} · 目标分支 Push {repository.enable_default_branch_pushes ? "开启" : "关闭"}</span>
        </div>
      </div>

      <div className="diagnosis-overview-card">
        <div className="diagnosis-overview-top">
          <span className="diagnosis-overview-label">Webhook 最近通过验证</span>
        </div>
        <div className="diagnosis-overview-value">
          <strong>{repository.last_webhook_at ? formatTime(repository.last_webhook_at) : "尚无通过验证的回调记录"}</strong>
        </div>
      </div>

      <div className="diagnosis-overview-card">
        <div className="diagnosis-overview-top">
          <span className="diagnosis-overview-label">评审模型</span>
          <Link to="/settings?tab=model">管理模型 →</Link>
        </div>
        <div className="diagnosis-overview-value">
          {models.error || limits.error ? <span>状态读取失败</span>
            : models.isLoading || limits.isLoading ? <span>读取中</span>
              : model ? <><strong>{model.name}</strong><span className="diagnosis-overview-sub">· {limits.data?.model_profile_id ? "项目指定" : "继承全局"}</span></>
                : <span>未找到可用模型</span>}
        </div>
      </div>

      <div className="diagnosis-overview-card">
        <div className="diagnosis-overview-top">
          <span className="diagnosis-overview-label">飞书通知</span>
          <Link to="/settings?tab=feishu">管理通知 →</Link>
        </div>
        <div className="diagnosis-overview-value">
          <strong>{target?.name ?? (repository.has_feishu_webhook ? "使用项目独立通知配置" : "未关联通知配置")}</strong>
        </div>
      </div>
    </section>

    <section className="diagnosis-card" aria-label="连接测试">
      <div className="diagnosis-card-head">
        <div className="diagnosis-card-title-group">
          <h3>连接测试</h3>
          {state?.status === "needs_check" && <Tag color="orange">当前配置待验证</Tag>}
        </div>
        <span className="diagnosis-warn-pill" role="note"><AlertTriangle size={13} aria-hidden="true" />模型测试可能产生费用，飞书测试会发送真实消息</span>
      </div>
      <div className="diagnosis-checks-grid">
        <ConnectionChecks token={token} kinds={["git", "gitlab"]} repositoryId={repository.id} compact variant="cards" />
        {model ? <ConnectionChecks token={token} kinds={["model"]} modelProfileId={model.id} enabled={Boolean(model.model && model.has_api_key)} compact variant="cards" />
          : <div className="connection-check-card is-unavailable"><div className="connection-check-card-info"><span className="connection-check-card-name">评审模型</span><span className="connection-check-card-time">尚未配置可用模型，配置后可测试。</span></div></div>}
        {repository.has_feishu_webhook ? <ConnectionChecks token={token} kinds={["feishu"]} {...(repository.feishu_target_id != null ? { notificationTargetId: repository.feishu_target_id } : { repositoryId: repository.id })} compact variant="cards" />
          : <div className="connection-check-card is-unavailable"><div className="connection-check-card-info"><span className="connection-check-card-name">飞书通知</span><span className="connection-check-card-time">未关联通知通道，配置后可测试。</span></div></div>}
      </div>
    </section>

    <section className="diagnosis-card" aria-label="最近接收事件">
      <div className="diagnosis-card-head">
        <h3>最近接收事件{eventCount > 0 ? `（最近 ${eventCount} 条）` : ""}</h3>
        <Link to={`/jobs?repository_id=${repository.id}`}>查看项目任务 →</Link>
      </div>
      {eventCount > 0 && <div className="diagnosis-event-list">
        {events.data?.items.map((event) => {
          const isPending = event.status === "queued" || event.status === "processing";
          const isAnomaly = !event.latest_job_id || Boolean(event.error) || event.status === "needs_attention";
          return <article key={event.id} className={`diagnosis-event-row${isAnomaly ? " is-warn" : ""}`}>
            <div className="diagnosis-event-main">
              <div className="diagnosis-event-left">
                <strong className="mono">#{event.id}</strong>
                <span>{event.mr_iid > 0 ? `MR !${event.mr_iid}` : "目标分支 Push"}</span>
                {event.latest_job_id
                  ? <Tag color="success">已生成 {event.job_count} 个任务</Tag>
                  : <Tag color={isPending ? "processing" : "volcano"}>{isPending ? (eventLabels[event.status] ?? event.status) : "未生成任务"}</Tag>}
              </div>
              <div className="diagnosis-event-right">
                <span className="diagnosis-event-time">{formatTime(event.created_at)}</span>
                {event.latest_job_id && <Link to={`/jobs/${event.latest_job_id}`}>查看最新任务 →</Link>}
              </div>
            </div>
            {event.error && <p className="form-error diagnosis-event-note">{event.error}</p>}
            {!event.latest_job_id && <p className="diagnosis-event-note">尚未生成任务。{isPending ? "请检查 Worker 是否运行并等待处理。" : "请核对事件处理原因、目标分支及重复提交；不要反复触发相同事件。"}</p>}
          </article>;
        })}
      </div>}
      {!events.isLoading && !events.error && events.data?.total === 0 && <p className="empty-inline">尚无已入库事件。请在 GitLab 核对回调地址、Secret、事件勾选与目标分支；未收到回调和收到但被忽略是两种情况。</p>}
    </section>
  </div>;
}
