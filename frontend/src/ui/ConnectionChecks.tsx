/**
 * @description 展示连接测试命令与 Worker 保存的最近结果。
 *
 * 测试请求只入队；状态以服务端记录为准，飞书测试会向目标群发送消息。
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Button, Tag } from "antd";
import { Activity } from "lucide-react";

import { apiRequest } from "../api/client";
import type { ConnectionCheck } from "../api/types";
import { formatTime } from "./format";
import { Status } from "./Status";

type CheckKind = ConnectionCheck["kind"];

const labels: Record<CheckKind, string> = {
  git: "Git",
  gitlab: "GitLab API",
  model: "模型",
  feishu: "飞书",
};

const cardLabels: Record<CheckKind, string> = {
  git: "Git 拉取",
  gitlab: "GitLab API",
  model: "评审模型",
  feishu: "飞书通知",
};

const cardRiskLabels: Partial<Record<CheckKind, string>> = {
  model: "可能计费",
  feishu: "发真实消息",
};

interface ConnectionChecksProps {
  /** 内存中的管理口令，只用于同源 API 请求。 */
  token: string;
  /** 要展示的诊断类型。 */
  kinds: readonly CheckKind[];
  /** 模型测试留空，项目测试须指定已接入仓库。 */
  repositoryId?: number;
  /** 指定保存的模型，测试不改变全局默认。 */
  modelProfileId?: number;
  /** 独立通知通道，无须先关联仓库。 */
  notificationTargetId?: number;
  /** 配置尚未保存时禁止发起测试。 */
  enabled?: boolean;
  /** 列表省略重复标题，保留测试状态和时间。 */
  compact?: boolean;
  /** 覆盖按钮显示文案，默认按检查类型拼接。 */
  buttonLabel?: string;
  /** 隐藏按钮旁的状态文本，交由卡片其他区域独立展示。 */
  hideStatus?: boolean;
  /** 紧凑双列卡片样式，适合嵌入配置表单底部快捷验证。 */
  variant?: "default" | "cards";
}

interface ConnectionCheckScope {
  kind: CheckKind;
  repositoryId?: number;
  modelProfileId?: number;
  notificationTargetId?: number;
}

/** 复用同一查询键读取连接测试记录，并在存在进行中任务时自动轮询。 */
function useConnectionChecksQuery(token: string) {
  return useQuery({
    queryKey: ["connection-checks"],
    queryFn: () => apiRequest<ConnectionCheck[]>(token, "/api/connection-checks"),
    refetchInterval: (current) => current.state.data?.some((check) => check.status === "queued" || check.status === "running") ? 2000 : false,
  });
}

function findLatestCheck(checks: ConnectionCheck[] | undefined, { kind, repositoryId, modelProfileId, notificationTargetId }: ConnectionCheckScope) {
  return checks?.find((check) => check.kind === kind && check.repository_id === (repositoryId ?? null) && (modelProfileId == null || check.model_profile_id === modelProfileId) && (notificationTargetId == null || check.notification_target_id === notificationTargetId));
}

/** 独立展示最近一次连接测试结果，复用连接测试查询缓存不额外发请求。 */
export function ConnectionCheckStatus({ token, kind, repositoryId, modelProfileId, notificationTargetId }: ConnectionCheckScope & {
  /** 内存中的管理口令，只用于同源 API 请求。 */ token: string;
}) {
  const query = useConnectionChecksQuery(token);
  const latest = findLatestCheck(query.data, { kind, repositoryId, modelProfileId, notificationTargetId });
  if (!latest) return <span className="connection-check-muted">尚未测试</span>;
  return <span className="connection-check-status" aria-live="polite">
    <Status value={latest.status} />
    <span className="connection-check-time" title={latest.config_current ? "当前连接配置" : "历史配置，需重新测试"}>
      {!latest.config_current ? "历史配置 · " : ""}{formatTime(latest.finished_at ?? latest.created_at)}
    </span>
    {latest.error && <span className="connection-check-error">{latest.error}</span>}
  </span>;
}

/** 创建测试任务并轮询未完成的服务端状态。 */
export function ConnectionChecks({ token, kinds, repositoryId, modelProfileId, notificationTargetId, enabled = true, compact = false, buttonLabel, hideStatus = false, variant = "default" }: ConnectionChecksProps) {
  const { modal } = App.useApp();
  const queryClient = useQueryClient();
  const query = useConnectionChecksQuery(token);
  const create = useMutation({
    mutationFn: (kind: CheckKind) => apiRequest<{ id: number; status: string }>(token, "/api/connection-checks", {
      method: "POST",
      body: JSON.stringify({ kind, repository_id: repositoryId ?? null, model_profile_id: modelProfileId, notification_target_id: notificationTargetId }),
    }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["connection-checks"] }),
  });
  function requestCheck(kind: CheckKind) {
    if (kind === "model" || kind === "feishu") {
      modal.confirm({ title: kind === "model" ? "测试已保存的模型？" : "向真实群发送测试消息？", content: kind === "model" ? "将调用该模型服务，可能产生费用；不会改变全局默认模型。" : "将向此已保存的通知目标发送一条真实测试消息，不会触发评审。", okText: "确认测试", cancelText: "取消", onOk: () => create.mutateAsync(kind) });
    } else create.mutate(kind);
  }

  return <div className={variant === "cards" ? "connection-checks connection-checks-cards" : "connection-checks"}>
    {!compact && <div className="connection-checks-heading">连接测试 · 最近结果</div>}
    {kinds.map((kind) => {
      const latest = findLatestCheck(query.data, { kind, repositoryId, modelProfileId, notificationTargetId });
      const busy = latest?.status === "queued" || latest?.status === "running";
      if (variant === "cards") {
        const riskLabel = cardRiskLabels[kind];
        return <div className="connection-check-card" key={kind}>
          <div className="connection-check-card-info" aria-live="polite">
            <div className="connection-check-card-top">
              <span className="connection-check-card-name">{cardLabels[kind]}</span>
              {latest ? <Status value={latest.status} /> : <span className="connection-check-muted">尚未测试</span>}
              {riskLabel && <Tag color="orange" className="connection-check-risk-tag">{riskLabel}</Tag>}
            </div>
            {latest && <span className="connection-check-card-time">{latest.config_current ? "当前配置" : "历史配置，需重测"} · {formatTime(latest.finished_at ?? latest.created_at)}</span>}
            {latest?.error && <span className="connection-check-error">{latest.error}</span>}
          </div>
          <Button size="small" icon={<Activity size={13} />} aria-label={`测试 ${labels[kind]}`} disabled={!enabled || busy || create.isPending} onClick={() => requestCheck(kind)}>测试</Button>
        </div>;
      }
      return <div className="connection-check-row" key={kind}>
        <Button icon={<Activity size={15} />} disabled={!enabled || busy || create.isPending} onClick={() => requestCheck(kind)}>{buttonLabel ?? `测试 ${labels[kind]}`}</Button>
        {!hideStatus && (latest ? <span className="connection-check-result" aria-live="polite"><Status value={latest.status} /><span>{latest.config_current ? "当前连接配置" : "历史配置，需重新测试"} · {formatTime(latest.finished_at ?? latest.created_at)}</span>{latest.error && <span className="connection-check-error">{latest.error}</span>}</span> : <span className="connection-check-muted">尚未测试</span>)}
      </div>;
    })}
    {query.error && <p className="form-error" role="alert">{query.error.message}</p>}
    {create.error && <p className="form-error" role="alert">{create.error.message}</p>}
  </div>;
}
