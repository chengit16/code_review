/** @description 运行视图突出初审队列、模型槽和并发，分离历史结论与运维风险；不推测告警语义。 */
import { Alert, Card, Tag } from "antd";
import { Link } from "react-router-dom";

import { formatTime } from "../../ui/format";
import { WorkerConcurrency } from "../WorkerConcurrency";
import { WorkerExecution } from "../WorkerExecution";
import type { OperationsSnapshot } from "./types";

function formatBackupAge(ageSeconds: number | null): string {
  if (ageSeconds == null || !Number.isFinite(ageSeconds)) return "时间未知";
  if (ageSeconds < 3600) return `${Math.max(1, Math.round(ageSeconds / 60))} 分钟前`;
  if (ageSeconds < 48 * 3600) return `${Math.round(ageSeconds / 3600)} 小时前`;
  return `${Math.round(ageSeconds / 86400)} 天前`;
}

/** 使用服务端执行状态而非有效结论统计，缺失或查询失败不展示假零。 */
export function OperationsRuntime({ data, token, active }: {
  /** 上次成功快照，读取失败可保留旧数据。 */ data?: OperationsSnapshot;
  /** 内存管理凭据。 */ token: string;
  /** 当前视图可见时才轮询并发配置。 */ active: boolean;
}) {
  const attention = data ? (data.jobs.failed ?? 0) + (data.jobs.partial ?? 0) : undefined;
  const infrastructure = data ? [
    ...(data.disk_free_bytes < 2 * 1024 ** 3 ? ["可用磁盘空间少于 2 GB"] : []),
    ...(!data.backup.healthy || data.backup.age_seconds == null || data.backup.age_seconds > 48 * 3600 ? ["最近备份缺失、副本检查未通过或超过 48 小时；请到维护与审计核对"] : []),
  ] : [];
  const failedDeliveries = (data?.deliveries.failed ?? 0) + (data?.recovery_deliveries?.failed ?? 0);
  const sentDeliveries = (data?.deliveries.sent ?? 0) + (data?.recovery_deliveries?.sent ?? 0);
  const hasAttention = (attention ?? 0) > 0 || failedDeliveries > 0;
  const queuedCount = data?.execution_jobs ? data.execution_jobs.queued ?? 0 : null;
  const runningCount = data?.execution_jobs ? data.execution_jobs.running ?? 0 : null;
  const activeWorkers = data?.scheduler?.active_worker_count ?? data?.scheduler?.worker_nodes?.filter((node) => node.alive).length;
  const diskFreeGb = data ? (data.disk_free_bytes / (1024 ** 3)).toFixed(1) : null;
  const diskHealthy = data ? data.disk_free_bytes >= 2 * 1024 ** 3 : false;
  const backupHealthy = Boolean(data?.backup.healthy && data.backup.age_seconds != null && data.backup.age_seconds <= 48 * 3600);
  const extraAlerts = (data?.alerts ?? []).filter((item) => !((attention ?? 0) > 0 && item.includes("失败或部分完成")));

  return <>
    <div className="operations-summary" aria-label="运行指标">
      <Card size="small">
        <div className="operations-kpi-head"><span className="operations-caption">初审排队</span>{queuedCount != null && queuedCount > 0 && <Link to="/jobs?view=active">查看 ›</Link>}</div>
        <strong className="operations-number">{queuedCount ?? "未知"}</strong>
        <small>{data?.oldest_pending_at ? `最早 ${formatTime(data.oldest_pending_at)}` : queuedCount === 0 ? "当前无等待任务" : ""}</small>
      </Card>
      <Card size="small">
        <div className="operations-kpi-head"><span className="operations-caption">初审运行</span>{runningCount != null && runningCount > 0 && <Link to="/jobs?view=active">查看 ›</Link>}</div>
        <strong className="operations-number">{runningCount ?? "未知"}</strong>
        <small>{runningCount === 0 ? "空闲待命" : ""}</small>
      </Card>
      <Card size="small">
        <div className="operations-kpi-head"><span className="operations-caption">模型执行 / 并发上限</span></div>
        <strong className="operations-number">{`${data?.scheduler?.running_model_tasks ?? "未知"} / ${data?.scheduler?.applied_concurrency ?? "未知"}`}</strong>
        <small>{activeWorkers != null ? `${activeWorkers} 个在线 Worker 共享` : ""}</small>
      </Card>
      <Card size="small" className={(attention ?? 0) > 0 ? "operations-kpi-warn" : undefined}>
        <div className="operations-kpi-head"><span className="operations-caption">待关注评审</span>{(attention ?? 0) > 0 && <Link to="/jobs?view=attention">查看任务 ›</Link>}</div>
        <strong className="operations-number">{attention ?? "未知"}</strong>
        <small>{(attention ?? 0) > 0 ? "含部分完成 / 失败历史" : attention === 0 ? "全部正常" : ""}</small>
      </Card>
    </div>
    {data && (hasAttention || infrastructure.length > 0 || extraAlerts.length > 0) && <div className="operations-attention">
      {(hasAttention || (data.alerts.length > 0 && extraAlerts.length === 0)) && <div className="operations-attention-bar" role="status">
        <span className="operations-attention-text">
          <i className="operations-attention-dot" aria-hidden="true" />
          {`${data.alerts.length > 0 ? "运行告警已触发 · " : ""}历史评审待关注 ${attention ?? 0} 项${failedDeliveries > 0 ? ` · 通知失败 ${failedDeliveries} 项` : ""}`}
        </span>
        <span className="operations-attention-links">
          {failedDeliveries > 0 && <Link to="/jobs?view=notification_failed">查看通知失败 ›</Link>}
          {data.alerts.length > 0 && <Link to="/operations?tab=alerts">告警设置 ›</Link>}
        </span>
      </div>}
      {infrastructure.length > 0 && <Alert type="warning" showIcon title="运维风险待核对" description={<>{infrastructure.join("；")}。<Link to="/operations?tab=maintenance">进入维护与审计</Link></>} />}
      {extraAlerts.length > 0 && <Alert type="warning" showIcon title={`运行告警（${extraAlerts.length} 项）`} description={<>{extraAlerts.join("；")} · <Link to="/operations?tab=alerts">查看告警设置</Link></>} />}
    </div>}
    <div className="operations-runtime-grid">
      <div className="operations-slots">
        <WorkerExecution
          snapshot={data?.scheduler}
          infrastructure={data ? <div className="operations-infra-strip">
            <div className="operations-infra-item">
              <span>可用磁盘空间</span>
              <strong>{diskFreeGb} GB <Tag color={diskHealthy ? "green" : "orange"}>{diskHealthy ? "充足" : "偏低"}</Tag></strong>
            </div>
            <div className="operations-infra-item">
              <span>PostgreSQL 最近备份</span>
              <strong>{formatBackupAge(data.backup.age_seconds)} <Tag color={backupHealthy ? "green" : "orange"}>{backupHealthy ? "正常" : "待核对"}</Tag></strong>
            </div>
            <div className="operations-infra-item">
              <span>飞书通知投递</span>
              <strong>已发送 {sentDeliveries} · 失败 {failedDeliveries}</strong>
            </div>
          </div> : undefined}
        />
      </div>
      <Card title="模型任务并发设置" extra={data?.scheduler?.config_version != null ? <span className="operations-caption">版本 v{data.scheduler.config_version}</span> : undefined} className="operations-capacity"><WorkerConcurrency token={token} active={active} execution={data?.scheduler} /></Card>
    </div>
  </>;
}
