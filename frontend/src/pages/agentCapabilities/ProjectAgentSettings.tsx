/** @description 仓库级 Agent 试点、评审方案和独立模型选择。 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Form, Select, Switch, Tag } from "antd";
import { Link } from "react-router-dom";

import { agentCatalogKey, getAgentCatalog, getAgentProject, saveAgentProject } from "../../api/agentCapabilities";
import type { AgentCatalog, AgentProject, AgentProjectInput } from "../../api/agentCapabilities";
import { apiRequest } from "../../api/client";
import type { ModelConfiguration } from "../../api/types";
import { QueryState } from "../../ui/QueryState";
import { useConfigurationDraft, useDraftStatus } from "../../ui/useConfigurationDraft";
import type { DraftStatus } from "../../ui/useConfigurationDraft";
import { AgentStepSequence } from "./AgentStepSequence";

interface Props { token: string; repositoryId: number; onStatusChange: (status: DraftStatus) => void }

function Editor({ token, repositoryId, onStatusChange, value, models, catalog }: Props & {
  value: AgentProject; models: ModelConfiguration[]; catalog: AgentCatalog;
}) {
  const baseline: AgentProjectInput = {
    enabled: value.enabled,
    shadow_excluded: value.shadow_excluded ?? false,
    scheme_id: value.scheme_id,
    model_profile_id: value.model_profile_id,
    version: value.version,
  };
  const draft = useConfigurationDraft(baseline);
  const input = draft.value ?? baseline;
  const client = useQueryClient();
  const key = ["agent-project", repositoryId];
  const save = useMutation({
    mutationFn: () => saveAgentProject(token, repositoryId, input),
    onSuccess: (result) => {
      client.setQueryData(key, result);
      draft.saved();
      void client.invalidateQueries({ queryKey: ["agent-comparisons"] });
      void client.invalidateQueries({ queryKey: agentCatalogKey });
    },
  });
  useDraftStatus(draft.dirty, save.isPending, onStatusChange);
  const scheme = draft.dirty && input.scheme_id !== baseline.scheme_id
    ? catalog.schemes.find((item) => item.id === (input.scheme_id ?? catalog.default_id))
    : value.effective_scheme;
  const model = models.find((item) => item.id === input.model_profile_id);
  const available = catalog.schemes.filter((item) => item.state === "published" || item.id === input.scheme_id);
  const modelName = model?.model ?? (input.model_profile_id === baseline.model_profile_id
    ? value.effective_model ?? "未解析" : "按项目配置解析");
  const pilotLabel = input.enabled === baseline.enabled
    ? input.enabled ? "已启用试点" : "试点关闭"
    : input.enabled ? "将启用试点" : "将关闭试点";
  const shadowLabel = input.shadow_excluded ? "已排除双跑" : "参与双跑";
  const statusText = save.isPending
    ? "正在保存 Agent 设置…"
    : draft.dirty
      ? "有未保存的更改，保存后生效"
      : save.isSuccess
        ? "Agent 设置已保存"
        : "当前配置已保存";
  return <div className="agent-settings-stack">
    {!value.manageable && <Alert type="info" title="这个仓库由服务配置管理" showIcon />}
    {value.unavailable_reason && <Alert type="warning" title={value.unavailable_reason} showIcon />}
    <Form layout="vertical" className="agent-project-form" disabled={!value.manageable || save.isPending} onFinish={() => save.mutate()}>
      <div className="agent-toggle-grid">
        <div className={`agent-toggle-card${input.enabled ? " is-on" : ""}`}>
          <div className="agent-toggle-info">
            <div className="agent-toggle-title-row">
              <label htmlFor="project-agent-enabled">启用仓库试点</label>
              <Tag color={input.enabled ? "blue" : "default"}>{pilotLabel}</Tag>
            </div>
            <p className="agent-toggle-desc">使用下方方案评审本仓库，关闭则回退标准流程</p>
          </div>
          <Switch id="project-agent-enabled" checked={input.enabled}
            onChange={(enabled) => draft.setValue({ ...input, enabled })} />
        </div>
        <div className={`agent-toggle-card${input.shadow_excluded ? " is-on" : ""}`}>
          <div className="agent-toggle-info">
            <div className="agent-toggle-title-row">
              <label htmlFor="project-agent-shadow-excluded">排除全量自动影子双跑</label>
              <Tag color={input.shadow_excluded ? "blue" : "default"}>{shadowLabel}</Tag>
            </div>
            <p className="agent-toggle-desc">跳过平台自动对比双跑，避免额外模型调用</p>
          </div>
          <Switch id="project-agent-shadow-excluded" checked={Boolean(input.shadow_excluded)}
            onChange={(shadow_excluded) => draft.setValue({ ...input, shadow_excluded })} />
        </div>
      </div>

      <div className="agent-select-grid">
        <Form.Item label="评审方案" htmlFor="project-agent-scheme">
          <Select id="project-agent-scheme" value={input.scheme_id ?? 0}
            options={[{ value: 0, label: `继承平台默认 · #${catalog.default_id}` },
              ...available.map((item) => ({ value: item.id, label: `#${item.id} · ${item.name}${item.state === "disabled" ? "（已停用）" : ""}` }))]}
            onChange={(id) => draft.setValue({ ...input, scheme_id: id || null })} />
        </Form.Item>
        <Form.Item
          label={<span className="agent-model-label-row"><span>Agent 模型</span><span className="agent-model-effective mono">当前：{modelName}</span></span>}
          htmlFor="project-agent-model"
        >
          <Select id="project-agent-model" value={input.model_profile_id ?? 0}
            options={[{ value: 0, label: "继承项目评审模型" },
              ...models.filter((item) => item.provider === "openai" || item.provider === "dashscope")
                .map((item) => ({ value: item.id, label: `${item.name} · ${item.model}` }))]}
            onChange={(id) => draft.setValue({ ...input, model_profile_id: id || null })} />
        </Form.Item>
      </div>

      {scheme && <div className="agent-project-effective agent-preview-card" aria-label="方案能力摘要">
        <div className="agent-preview-top">
          <span className="agent-preview-label">当前生效执行预览</span>
          <div className="agent-fact-pills">
            <span className="agent-fact-pill">Skill <strong>{scheme.document.skill_ids.length} 项</strong></span>
            <span className="agent-fact-pill">补查 <strong>{scheme.document.files.length} 条</strong></span>
            <span className="agent-fact-pill">MCP <strong>{scheme.document.mcp?.tool ?? "未配置"}</strong></span>
            <span className="agent-fact-pill is-model">模型 <strong className="mono">{modelName}</strong></span>
          </div>
        </div>
        <AgentStepSequence steps={scheme.document.steps} variant="chips" />
      </div>}

      <div className="publication-save-row agent-save-row">
        <span className={`repository-footer-status${draft.dirty ? " is-dirty" : save.isSuccess ? " is-saved" : ""}`} role="status">
          <span className="repository-status-dot" aria-hidden="true" />
          <span>{statusText}</span>
        </span>
        <div className="agent-save-actions">
          {draft.dirty && <Button onClick={draft.saved} disabled={save.isPending}>放弃更改</Button>}
          <Button type="primary" htmlType="submit" loading={save.isPending} disabled={!draft.dirty || !value.manageable || save.isPending}>保存 Agent 设置</Button>
        </div>
      </div>
    </Form>
    {save.error && <Alert type="error" showIcon title={save.error.message} description="你的更改已保留。" />}
  </div>;
}

/** 配置项只在打开 Agent 标签后读取。 */
export function ProjectAgentSettings(props: Props) {
  const { token, repositoryId } = props;
  const project = useQuery({
    queryKey: ["agent-project", repositoryId],
    queryFn: ({ signal }) => getAgentProject(token, repositoryId, signal),
  });
  const catalog = useQuery({ queryKey: agentCatalogKey, queryFn: ({ signal }) => getAgentCatalog(token, signal) });
  const models = useQuery({ queryKey: ["model-profiles"],
    queryFn: ({ signal }) => apiRequest<ModelConfiguration[]>(token, "/api/model-profiles", { signal }) });
  return <section className="section">
    <div className="section-head"><h3>仓库 Agent 设置</h3><Link to="/settings?tab=agent">管理评审方案 →</Link></div>
    <QueryState loading={project.isPending || catalog.isPending || models.isPending}
      error={project.error ?? catalog.error ?? models.error}
      onRetry={() => { void project.refetch(); void catalog.refetch(); void models.refetch(); }} />
    {project.data && catalog.data && models.data && <Editor key={repositoryId} {...props}
      value={project.data} catalog={catalog.data} models={models.data} />}
  </section>;
}
