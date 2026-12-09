/** @description 项目执行参数单独保存；保持与仓库身份编辑解耦。 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Checkbox, Collapse, InputNumber } from "antd";
import { useId } from "react";

import { apiRequest } from "../api/client";
import type { ModelConfiguration } from "../api/types";
import { QueryState } from "../ui/QueryState";
import { RouteButton } from "../ui/RouteButton";
import { SelectField } from "../ui/SelectField";
import { useConfigurationDraft, useDraftStatus } from "../ui/useConfigurationDraft";
import type { DraftStatus } from "../ui/useConfigurationDraft";

interface Limits { model_profile_id: number | null; timeout_seconds: number | null; max_files: number | null; max_tokens_budget: number | null; newline_filter_enabled: boolean }

function Form({ token, repositoryId, value, models, onStatusChange }: { token: string; repositoryId: number; value: Limits; models: ModelConfiguration[]; onStatusChange?: (status: DraftStatus) => void }) {
  const fieldId = useId();
  const state = useConfigurationDraft(value);
  const draft = state.value ?? value;
  const client = useQueryClient();
  const save = useMutation({ mutationFn: (input: Limits) => apiRequest(token, `/api/repositories/${repositoryId}/limits`, { method: "PUT", body: JSON.stringify(input) }), onSuccess: (_result, input) => { client.setQueryData(["project-limits", repositoryId], input); state.saved(); void client.invalidateQueries({ queryKey: ["effective-configuration", repositoryId] }); void client.invalidateQueries({ queryKey: ["project-limits", repositoryId] }); } });
  useDraftStatus(state.dirty, save.isPending, onStatusChange);
  const defaultModel = models.find((model) => model.enabled);
  const statusText = save.isPending ? "正在保存评审参数…" : state.dirty ? "有未保存的更改，保存后生效" : save.isSuccess ? "评审参数已保存" : "当前配置已保存";
  const hasCustomLimits = draft.timeout_seconds !== null || draft.max_files !== null || draft.max_tokens_budget !== null;
  const limitsSummary = hasCustomLimits ? "已设置项目级覆盖" : "留空继承全局默认";
  return <form className="repository-limits-form" onSubmit={(event) => { event.preventDefault(); save.mutate(draft); }}>
    <fieldset className="configuration-fields repository-limits-fieldset" disabled={save.isPending}>
      <div className="repository-field-block">
        <SelectField label="评审模型" value={draft.model_profile_id ? String(draft.model_profile_id) : "global"} onValueChange={(value) => state.setValue({ ...draft, model_profile_id: value === "global" ? null : Number(value) })} options={[{ value: "global", label: defaultModel ? `继承全局默认（${defaultModel.name}）` : "继承全局默认模型" }, ...models.map((model) => ({ value: String(model.id), label: model.name }))]} />
      </div>
      <div className="repository-limits-check-row">
        <Checkbox aria-label="自动过滤纯换行文件" checked={draft.newline_filter_enabled} onChange={(event) => state.setValue({ ...draft, newline_filter_enabled: event.target.checked })}>自动过滤纯换行文件</Checkbox>
        <span className="repository-field-rule">仅排除纯 CRLF/LF 换行变更</span>
      </div>
      <div className="repository-webhook-collapse">
        <Collapse ghost size="small" defaultActiveKey={hasCustomLimits ? ["advanced-limits"] : []} items={[{
          key: "advanced-limits",
          label: <div className="repository-webhook-collapse-head"><span>执行限制（可选）</span><span className="repository-form-card-meta">{limitsSummary}</span></div>,
          children: <div className="repository-limits-grid">
            <div className="repository-field-block">
              <div className="repository-field-head">
                <label htmlFor={`${fieldId}-timeout`}>超时（秒）</label>
                <span className="repository-field-rule">60–14400 秒，留空继承全局</span>
              </div>
              <InputNumber id={`${fieldId}-timeout`} min={60} max={14400} precision={0} style={{ width: "100%" }} placeholder="继承全局" value={draft.timeout_seconds} onChange={(value) => state.setValue({ ...draft, timeout_seconds: value === null ? null : Number(value) })} />
            </div>
            <div className="repository-field-block">
              <div className="repository-field-head">
                <label htmlFor={`${fieldId}-max-files`}>最多文件数</label>
                <span className="repository-field-rule is-warn">超限直接失败，留空不限</span>
              </div>
              <InputNumber id={`${fieldId}-max-files`} min={1} max={5000} precision={0} style={{ width: "100%" }} placeholder="不限制" value={draft.max_files} onChange={(value) => state.setValue({ ...draft, max_files: value === null ? null : Number(value) })} />
            </div>
            <div className="repository-field-block">
              <div className="repository-field-head">
                <label htmlFor={`${fieldId}-tokens`}>Token 预算</label>
                <span className="repository-field-rule">留空不限制</span>
              </div>
              <InputNumber id={`${fieldId}-tokens`} min={1000} max={100000000} precision={0} style={{ width: "100%" }} placeholder="不限制" value={draft.max_tokens_budget} onChange={(value) => state.setValue({ ...draft, max_tokens_budget: value === null ? null : Number(value) })} />
            </div>
          </div>,
        }]} />
      </div>
      <div className="publication-save-row">
        <span className={`repository-footer-status${state.dirty ? " is-dirty" : save.isSuccess ? " is-saved" : ""}`} role="status">
          <span className="repository-status-dot" aria-hidden="true" />
          <span>{statusText}</span>
        </span>
        <Button type="primary" htmlType="submit" disabled={!state.dirty || save.isPending} loading={save.isPending}>保存评审参数</Button>
      </div>
    </fieldset>
    {save.error && <Alert type="error" showIcon title={`保存失败：${save.error.message}`} />}
  </form>;
}

/** 仅在项目编辑时请求；模型密钥仍归评审模型页面维护。 */
export function ProjectReviewLimits({ token, repositoryId, onStatusChange }: { /** 内存口令。 */ token: string; /** 项目 ID。 */ repositoryId: number; /** 汇总草稿与写入状态。 */ onStatusChange?: (status: DraftStatus) => void }) {
  const limits = useQuery({ queryKey: ["project-limits", repositoryId], queryFn: async () => { const value = await apiRequest<Limits>(token, `/api/repositories/${repositoryId}/limits`); return { ...value, newline_filter_enabled: Boolean(value.newline_filter_enabled) }; } });
  const models = useQuery({ queryKey: ["model-profiles"], queryFn: () => apiRequest<ModelConfiguration[]>(token, "/api/model-profiles") });
  return <section className="section"><div className="section-head"><h3>项目评审参数</h3><RouteButton to={`/review-rules?repository=${repositoryId}`}>查看本项目评审规则</RouteButton></div><QueryState loading={limits.isLoading || models.isLoading} error={limits.error || models.error} onRetry={() => { void limits.refetch(); void models.refetch(); }} />{limits.data && <Form onStatusChange={onStatusChange} token={token} repositoryId={repositoryId} value={limits.data} models={models.data ?? []} />}</section>;
}
