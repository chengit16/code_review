/** @description 按项目展示可完成的连接准备清单；仅轮询已保存事实，不自动调用模型或发送消息。 */
import { useQuery } from "@tanstack/react-query";
import { Progress, Select, Tag } from "antd";
import { ArrowLeft, BookOpen, CheckCircle2, Clock } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";

import { apiRequest } from "../api/client";
import { getEffectiveConfiguration } from "../api/services/setup";
import type { ConnectionCheck, ModelConfiguration, Repository } from "../api/types";
import { PageHeader } from "../ui/PageHeader";
import { ReadFeedback } from "../ui/ReadFeedback";
import { RouteButton } from "../ui/RouteButton";
import { formatTime } from "../ui/format";

/** 平台准备与项目连接分开；历史任务不冒充当前版本的端到端验收。 */
export function OnboardingPage({ token }: { /** 内存管理会话。 */ token: string }) {
  const [params, setParams] = useSearchParams();
  const repositories = useQuery({ queryKey: ["repositories"], queryFn: ({ signal }) => apiRequest<Repository[]>(token, "/api/repositories", { signal }) });
  const models = useQuery({ queryKey: ["model-profiles"], queryFn: ({ signal }) => apiRequest<ModelConfiguration[]>(token, "/api/model-profiles", { signal }) });
  const checks = useQuery({ queryKey: ["connection-checks"], queryFn: ({ signal }) => apiRequest<ConnectionCheck[]>(token, "/api/connection-checks", { signal }), refetchInterval: 5000 });
  const requested = Number(params.get("repository"));
  const repo = repositories.data?.find((item) => item.id === requested) ?? repositories.data?.[0];
  const effective = useQuery({ queryKey: ["effective-configuration", repo?.id], queryFn: ({ signal }) => getEffectiveConfiguration(token, repo?.id ?? 0, signal), enabled: Boolean(repo) });
  const passed = (kind: ConnectionCheck["kind"], match: (check: ConnectionCheck) => boolean) => {
    const latest = checks.data?.filter((check) => check.kind === kind && match(check)).sort((a, b) => b.id - a.id).find((check) => check.kind === kind && match(check));
    return latest?.status === "passed" && latest.config_current === true;
  };
  const model = effective.data?.model;
  const notificationReady = repo && (!repo.has_feishu_webhook || passed("feishu", (check) => check.repository_id === repo.id || (repo.feishu_target_id != null && check.notification_target_id === repo.feishu_target_id)));
  const connection = (section: string) => repo ? `/repositories?repository=${repo.id}&section=${section}` : "/repositories";
  const steps = [
    { title: "保存项目接入", done: Boolean(repo), description: repo ? `${repo.name} · ${(repo.target_branches ?? [repo.target_branch]).join("、")}${repo.enabled ? " · 接收已启用" : " · 接收已暂停，启用后才会自动处理事件"}` : "添加仓库，可从 HTTPS 地址获取项目资料，自动识别项目身份。", to: connection("connection"), action: repo ? "核对接入" : "添加仓库" },
    { title: "验证当前评审模型", done: Boolean(model?.complete && passed("model", (check) => check.model_profile_id === model.id)), description: model ? `${model.source === "project" ? "项目指定" : "继承全局默认"}：${model.name ?? "未配置"}。连接测试可能产生费用，保存和默认切换不会自动测试。` : "全局默认模型未配置。连接测试可能产生费用。", to: model?.complete ? "/settings?tab=model" : connection("review"), action: model?.complete ? "配置或测试模型" : "配置模型" },
    { title: "验证 Git 与 GitLab API", done: Boolean(repo && passed("git", (check) => check.repository_id === repo.id) && passed("gitlab", (check) => check.repository_id === repo.id)), description: "只认可当前连接字段的最近测试；地址、分支或令牌修改后需重新验证。", to: connection("connection"), action: "测试项目连接" },
    { title: "通知按需配置", done: Boolean(notificationReady), description: repo?.has_feishu_webhook ? "此项目选择了通知，请明确测试已保存目标；会向真实群发送消息。" : "此项目未选择通知，允许跳过；以后可在基础接入中关联通道。", to: repo?.feishu_target_id != null ? "/settings?tab=feishu" : connection("diagnosis"), action: repo?.has_feishu_webhook ? "测试通知通道" : "关联通知" },
  ];
  const known = repositories.isSuccess && models.isSuccess && checks.isSuccess && (!repo || effective.isSuccess);
  const complete = steps.filter((step) => step.done).length;
  const allReady = known && complete === steps.length;
  const firstPendingTitle = steps.find((step) => !step.done)?.title;
  return <div className="page setup-migration">
    <PageHeader title="项目接入清单" actions={<div className="setup-header-actions">
      <RouteButton to="/repositories"><ArrowLeft size={14} aria-hidden="true" /> 返回项目配置</RouteButton>
      <Select className="setup-header-project-select" virtual={false} aria-label="当前项目" value={repo?.id} placeholder="请先添加仓库" options={repositories.data?.map((item) => ({ value: item.id, label: item.name }))} onChange={(value) => { const next = new URLSearchParams(params); next.set("repository", String(value)); setParams(next); }} />
    </div>} />
    <div className="setup-feedback"><ReadFeedback name="项目" loading={repositories.isPending} error={repositories.error} onRetry={() => void repositories.refetch()} /><ReadFeedback name="模型" loading={models.isPending} error={models.error} onRetry={() => void models.refetch()} /><ReadFeedback name="连接测试" loading={checks.isPending} error={checks.error} onRetry={() => void checks.refetch()} />{repo && <ReadFeedback name="生效配置" loading={effective.isPending} error={effective.error} onRetry={() => void effective.refetch()} />}</div>
    <section className="setup-project-summary setup-summary-bar" aria-label="连接准备进度">
      <div className="setup-summary-repo">
        <span className="setup-summary-name">{repo?.name ?? "尚未添加仓库"}</span>
        {repo && <span className="setup-summary-branch mono">{(repo.target_branches ?? [repo.target_branch]).join("、")}</span>}
        {repo && <Tag color={repo.enabled ? "success" : "default"}>{repo.enabled ? "接收已启用" : "接收已暂停"}</Tag>}
      </div>
      <div className="setup-progress-inline">
        <span className="setup-progress-label">接入准备</span>
        <strong className="setup-progress-count">{known ? `${complete} / ${steps.length}` : "待确认"}</strong>
        <div className="setup-progress-track"><Progress percent={known ? complete / steps.length * 100 : 0} showInfo={false} size="small" /></div>
      </div>
    </section>
    <div className="setup-desktop-grid">
      <section className="section setup-checklist-card">
        {(known ? [{ title: "待完成", items: steps.filter((step) => !step.done) }, { title: "已具备", items: steps.filter((step) => step.done) }]
          : [{ title: "连接检查", items: steps }]).filter((group) => group.items.length).map((group) => <div key={group.title} className="setup-check-group">
          <div className="setup-check-group-head">
            <h2>{group.title}</h2>
            <span className="setup-check-group-count">{group.items.length} 项</span>
          </div>
          <ul>{group.items.map((step) => {
            const isPrimary = !step.done && step.title === firstPendingTitle;
            return <li key={step.title}>
              <div className="setup-step-main">
                <span className={`setup-step-icon${step.done ? " is-done" : " is-pending"}`} aria-hidden="true">
                  {step.done ? <CheckCircle2 size={18} /> : <Clock size={18} />}
                </span>
                <div className="setup-step-copy">
                  <h3>{step.title}</h3>
                  <p>{step.description}</p>
                </div>
              </div>
              {step.done
                ? <Link className="setup-step-link" to={step.to}>{step.action}<span aria-hidden="true"> ›</span></Link>
                : <RouteButton type={isPrimary ? "primary" : "default"} to={step.to}>{step.action}</RouteButton>}
            </li>;
          })}</ul>
        </div>)}
      </section>
      <div className="setup-aside">
        <section className="section setup-aside-card">
          <div className="setup-aside-head">
            <h2>Webhook 与试跑</h2>
            <Tag color={allReady ? "success" : "warning"}>{allReady ? "已就绪" : "准备中"}</Tag>
          </div>
          <dl className="setup-kv-list">
            <div><dt>最近回调</dt><dd>{repo?.last_webhook_at ? formatTime(repo.last_webhook_at) : "尚无记录"}</dd></div>
            <div><dt>最近任务</dt><dd>{effective.data?.latest_job ? <Link className="setup-kv-link" to={`/jobs/${effective.data.latest_job.id}`}>#{effective.data.latest_job.id} · {effective.data.latest_job.status} ›</Link> : "尚无记录"}</dd></div>
          </dl>
          <p className="setup-aside-note">{allReady ? "连接准备已完成，提交一次 MR 即可验收。触发后可在「评审任务」查看执行状态、发现列表与通知结果。" : "完成模型和项目连接验证后，在 GitLab 配置 Webhook，再通过 MR 验证评审结果。"}</p>
          <details className="setup-guide-details">
            <summary><BookOpen size={14} aria-hidden="true" /> 查看配置指引</summary>
            <p>在仓库 Settings → Webhooks 填入回调地址与 Secret，勾选 Merge request events，按需勾选 Push events。提交或更新一次 MR 后查看评审任务。</p>
          </details>
        </section>
        <section className="section setup-aside-card">
          <h2>平台配置</h2>
          <dl className="setup-kv-list setup-platform-kv">
            <div><dt>已保存模型</dt><dd><Link className="setup-kv-link" to="/settings?tab=model">{models.isSuccess ? `${models.data.length} 个` : "查看模型"} ›</Link></dd></div>
            <div><dt>共用评审规则</dt><dd><Link className="setup-kv-link" to="/review-rules">查看规则 ›</Link></dd></div>
            <div><dt>通知通道</dt><dd><Link className="setup-kv-link" to="/settings?tab=feishu">查看通道 ›</Link></dd></div>
          </dl>
        </section>
      </div>
    </div>
  </div>;
}
