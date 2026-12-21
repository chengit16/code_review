/** @description 管理 OCR 模型配置与连接测试；密钥只留在编辑草稿，启用约束和写入授权由服务端执行。 */

import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Grid, AutoComplete, Button, Card, Collapse, Divider, Input, Select, Space, Tag, Tooltip } from "antd";
import { ChevronRight, Pencil, Plus, RefreshCw, Star, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";

import { apiRequest } from "../api/client";
import type { ModelConfiguration, ReasoningEffort } from "../api/types";
import { ConnectionChecks, ConnectionCheckStatus } from "../ui/ConnectionChecks";
import { ListTable } from "../ui/ListTable";
import { ConfigurationCards } from "../ui/ConfigurationCards";
import { ListSearch, ListStatusNav } from "../ui/ListControls";
import { IconAction } from "../ui/IconAction";
import { Modal } from "../ui/Modal";
import { PageHeader } from "../ui/PageHeader";
import { QueryState } from "../ui/QueryState";
import { SelectField } from "../ui/SelectField";
import { confirmDiscard, UnsavedChangesGuard } from "../ui/UnsavedChangesGuard";
import { useLocalList } from "../ui/useLocalList";

import "../styles/configuration-lists.css";

interface ModelForm {
  name: string;
  provider: string;
  model: string;
  base_url: string;
  api_key: string;
  price_currency: "CNY" | "USD";
  input_price_per_million: string;
  output_price_per_million: string;
  reasoning_effort: ReasoningEffort;
}

const REASONING_EFFORT_OPTIONS: { value: ReasoningEffort; label: string }[] = [
  { value: "", label: "默认（跟随模型）" },
  { value: "low", label: "低（low）" },
  { value: "medium", label: "中（medium）" },
  { value: "high", label: "高（high）" },
  { value: "max", label: "最高（max）" },
];

const initial: ModelForm = { name: "", provider: "dashscope", model: "", base_url: "", api_key: "", price_currency: "CNY", input_price_per_million: "", output_price_per_million: "", reasoning_effort: "" };

/** 将输入输出单价格式化为卡片直出文案；价格未配置时不按零计算。 */
function formatModelPricing(profile: ModelConfiguration): { text: string; title?: string } {
  const symbol = profile.price_currency === "USD" ? "$" : "¥";
  const input = profile.input_price_per_million?.trim();
  const output = profile.output_price_per_million?.trim();
  if (input && output) return { text: `${symbol}${input} / ${symbol}${output} · 百万 Token` };
  if (input || output) {
    return {
      text: `输入 ${input ? `${symbol}${input}` : "未配置"} / 输出 ${output ? `${symbol}${output}` : "未配置"}`,
      title: "价格未配置不按零计算",
    };
  }
  return { text: "未配置单价", title: "价格未配置不按零计算" };
}

/** 维护模型配置与连接测试；密钥仅保留在当前编辑表单。 */
export function SettingsPage({ token, embedded = false, actionsHost }: {
  /** 内存中的管理口令。 */ token: string;
  /** 嵌入系统设置时省略独立页面留白；服务端仍负责授权。 */ embedded?: boolean;
  /** 嵌入页头提供新增入口位置。 */ actionsHost?: HTMLElement | null;
}) {
  const queryClient = useQueryClient();
  const profiles = useQuery({ queryKey: ["model-profiles"], queryFn: () => apiRequest<ModelConfiguration[]>(token, "/api/model-profiles") });
  const usage = useQuery({ queryKey: ["model-usage"], queryFn: () => apiRequest<Record<string, number>>(token, "/api/model-profile-usage") });
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ModelConfiguration | null>(null);
  const [form, setForm] = useState<ModelForm>(initial);
  const [baseline, setBaseline] = useState<ModelForm>(initial);
  const dirty = open && JSON.stringify(form) !== JSON.stringify(baseline);
  const closeEditor = () => { if (!create.isPending && !update.isPending && confirmDiscard(dirty)) { setOpen(false); setForm(initial); } };
  const [feedback, setFeedback] = useState("");
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["model-profiles"] });
  };
  const create = useMutation({
    mutationFn: async (input: ModelForm) => {
      const created = await apiRequest<ModelConfiguration>(token, "/api/model-profiles", {
        method: "POST",
        body: JSON.stringify({
          ...input,
          input_price_per_million: input.input_price_per_million || null,
          output_price_per_million: input.output_price_per_million || null,
        }),
      });
      const hasDefault = Boolean(profiles.data?.some((item) => item.enabled));
      let autoActivated = false;
      if (!hasDefault && !created.enabled && created.model && created.has_api_key) {
        try {
          await apiRequest<ModelConfiguration>(token, `/api/model-profiles/${created.id}/activate`, { method: "POST" });
          autoActivated = true;
        } catch {
          // 自动设为默认失败不影响保存成功，用户可在卡片上手动启用。
        }
      }
      return { created, autoActivated };
    },
    onSuccess: ({ autoActivated }) => {
      setOpen(false);
      setForm(initial);
      setFeedback(autoActivated ? "模型已保存并自动设为全局默认" : "模型已保存；请测试此配置，再按需设为全局默认");
      refresh();
    },
  });
  const update = useMutation({
    mutationFn: ({ id, input }: { id: number; input: ModelForm }) => {
      const payload: Partial<ModelForm> = { ...input };
      if (!payload.api_key) delete payload.api_key;
      return apiRequest<ModelConfiguration>(token, `/api/model-profiles/${id}`, {
        method: "POST", body: JSON.stringify({ ...payload, input_price_per_million: input.input_price_per_million || null, output_price_per_million: input.output_price_per_million || null }),
      });
    },
    onSuccess: () => { setOpen(false); setEditing(null); setForm(initial); setFeedback("模型配置已更新"); refresh(); },
  });
  const catalog = useMutation({
    mutationFn: (input: Pick<ModelForm, "provider" | "base_url" | "api_key"> & { profile_id?: number }) =>
      apiRequest<{ models: string[] }>(token, "/api/model-catalog", {
        method: "POST", body: JSON.stringify(input),
      }),
  });
  // 目录只对发起请求时的凭据与端点有效，旧响应不能覆盖新的编辑输入。
  const catalogMatches = open && catalog.variables?.provider === form.provider
    && catalog.variables?.base_url === form.base_url && catalog.variables?.api_key === form.api_key
    && catalog.variables?.profile_id === editing?.id;
  const catalogModels = catalogMatches ? catalog.data?.models ?? [] : [];
  const activate = useMutation({
    mutationFn: (id: number) => apiRequest<ModelConfiguration>(token, `/api/model-profiles/${id}/activate`, { method: "POST" }),
    onSuccess: () => { setFeedback("全局默认模型已更新"); refresh(); },
  });
  const remove = useMutation({
    mutationFn: (id: number) => apiRequest<{ status: string }>(token, `/api/model-profiles/${id}`, { method: "DELETE" }),
    onSuccess: () => { setFeedback("模型配置已删除"); refresh(); },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (editing) update.mutate({ id: editing.id, input: form });
    else create.mutate(form);
  }
  function beginEdit(profile: ModelConfiguration) {
    catalog.reset();
    setEditing(profile);
    const draft: ModelForm = { name: profile.name, provider: profile.provider, model: profile.model, base_url: profile.base_url, api_key: "", price_currency: profile.price_currency, input_price_per_million: profile.input_price_per_million ?? "", output_price_per_million: profile.output_price_per_million ?? "", reasoning_effort: profile.reasoning_effort ?? "" };
    setBaseline(draft);
    setForm(draft);
    create.reset();
    update.reset();
    setOpen(true);
  }
  // 全局默认模型置顶展示，同状态内保持服务端原顺序。
  const sortedProfiles = profiles.error || !profiles.data
    ? undefined
    : [...profiles.data].sort((a, b) => Number(Boolean(b.enabled)) - Number(Boolean(a.enabled)));
  const list = useLocalList(sortedProfiles, (item) => `${item.name} ${item.model} ${item.provider} ${item.base_url}`, (item) => item.enabled ? "enabled" : "disabled", "model_");
  function activateProfile(profile: ModelConfiguration) {
    if (window.confirm(`将“${profile.name}”设为全局默认模型？继承全局默认配置的项目将使用此模型。`)) activate.mutate(profile.id);
  }
  function deleteProfile(profile: ModelConfiguration) {
    if (window.confirm(`确定删除模型“${profile.name}”？`)) remove.mutate(profile.id);
  }
  const wide = Grid.useBreakpoint().lg;
  const addButton = <Button type="primary" icon={<Plus size={17} />} onClick={() => { setEditing(null); setBaseline(initial); setForm(initial); create.reset(); update.reset(); catalog.reset(); setOpen(true); }}>新增模型</Button>;
  return <div className={`configuration-list-page ${embedded ? "settings-content" : "page"}`}>
    {!embedded && <PageHeader headingLevel={1} title="评审模型" actions={addButton} />}
    {embedded && actionsHost && createPortal(addButton, actionsHost)}
    <UnsavedChangesGuard dirty={dirty} />
    {feedback && <p className="form-success" role="status">{feedback}</p>}
    {(activate.error || remove.error) && <p className="form-error" role="alert">{(activate.error || remove.error)?.message}</p>}
    <QueryState loading={profiles.isLoading} error={profiles.error} />
    <section className="configuration-catalog list-surface configuration-table-card" aria-label="模型配置">
      <div className="configuration-toolbar">
        <ListStatusNav value={list.status} labels={{ all: "全部", enabled: "全局默认", disabled: "非默认" }} counts={list.counts} onChange={(value) => list.update("status", value)} />
        <div className="configuration-toolbar-right">
          <ListSearch compact key={list.q} label="搜索配置" placeholder="搜索模型名称、标识或端点" value={list.q} onSearch={(value) => list.update("q", value)} />
        </div>
      </div>
      {wide ? <section aria-label="模型配置列表"><ListTable<ModelConfiguration> rowKey="id" size="small" tableLayout="fixed" dataSource={list.filtered ?? []} loading={profiles.isFetching} pagination={list.pagination}
        scroll={{ x: 760 }} rowClassName={(profile) => (profile.enabled ? "configuration-row-default" : "")}
        locale={{ emptyText: profiles.error ? "无法读取评审模型" : list.q ? "没有匹配的模型配置" : "尚无模型配置" }}
        expandable={{
          columnWidth: 44,
          expandIcon: ({ expanded, onExpand, record }) => (
            <button
              type="button"
              className={`configuration-expand-btn${expanded ? " is-open" : ""}`}
              aria-label={`${expanded ? "收起" : "展开"} ${record.name || "未命名模型"} 详情`}
              aria-expanded={expanded}
              onClick={(event) => onExpand(record, event)}
            >
              <ChevronRight size={14} />
            </button>
          ),
          expandedRowRender: (profile) => {
            const pricing = formatModelPricing(profile);
            return <div className="catalog-detail">
              <span>Provider：<strong>{profile.provider === "dashscope" ? "百炼 / DashScope" : profile.provider}</strong></span>
              <span>端点：<span className="mono">{profile.base_url || "Provider 内置端点"}</span></span>
              <span title={pricing.title}>单价：{pricing.text}</span>
              {profile.reasoning_effort && <Tag>推理强度 {profile.reasoning_effort}</Tag>}
            </div>;
          },
        }}
        columns={[
          { title: "名称", key: "name", width: "19%", render: (_, profile) => <div className="model-name-cell">
            <strong>{profile.name || "未命名模型"}</strong>
            {(!profile.model || !profile.has_api_key) && <Tag color="orange" className="model-draft-tag">草稿待补全</Tag>}
          </div> },
          { title: "模型", key: "model", width: "23%", render: (_, profile) => profile.model
            ? <span className="model-identifier-badge mono" title={profile.model}>{profile.model}</span>
            : <span className="scope-muted-text">尚未填写模型标识</span> },
          { title: "使用范围", key: "default", width: "15%", render: (_, profile) => profile.enabled
            ? <Tag color="blue">全局默认</Tag>
            : <span className="scope-muted-text">非默认</span> },
          { title: "项目指定", key: "usage", width: "14%", render: (_, profile) => {
            if (!usage.isSuccess) return <span className="scope-muted-text">待确认</span>;
            const count = usage.data[String(profile.id)] ?? 0;
            return <span className={count === 0 ? "usage-muted-text" : "usage-active-text"}>{count} 个项目</span>;
          } },
          { title: "连接测试", key: "status", width: "15%", render: (_, profile) => <ConnectionCheckStatus token={token} kind="model" modelProfileId={profile.id} hideTime /> },
          { title: "操作", key: "actions", width: 156, render: (_, profile) => {
            const isDefault = Boolean(profile.enabled);
            return <div className="table-icon-actions model-icon-actions">
              <ConnectionChecks compact hideStatus iconOnly iconTooltip="测试连接" targetLabel={profile.name} token={token} kinds={["model"]} modelProfileId={profile.id} enabled={Boolean(profile.model && profile.has_api_key)} />
              <IconAction className="table-icon-btn" label={`编辑 ${profile.name}`} hint="编辑模型" type="text" size="small" icon={<Pencil size={15} />} onClick={() => beginEdit(profile)} />
              <Tooltip title={isDefault ? "当前为全局默认" : "设为默认"}>
                <span>
                  <Button
                    type="text"
                    size="small"
                    className={`table-icon-btn${isDefault ? " is-default-star" : ""}`}
                    icon={<Star size={15} fill={isDefault ? "currentColor" : "none"} />}
                    aria-label={isDefault ? `${profile.name} 当前为全局默认` : `将 ${profile.name} 设为默认`}
                    disabled={isDefault || activate.isPending}
                    onClick={() => activateProfile(profile)}
                  />
                </span>
              </Tooltip>
              <Divider type="vertical" className="table-icon-divider" />
              <Tooltip title={isDefault ? "全局默认模型不可删除，请先切换其他默认模型" : "删除模型"}>
                <span>
                  <Button
                    type="text"
                    size="small"
                    danger={!isDefault}
                    className="table-icon-btn is-danger"
                    icon={<Trash2 size={15} />}
                    aria-label={`删除 ${profile.name}`}
                    disabled={isDefault || remove.isPending}
                    onClick={() => deleteProfile(profile)}
                  />
                </span>
              </Tooltip>
            </div>;
          } },
        ]} /></section> : <ConfigurationCards label="模型配置列表" list={list} loading={profiles.isFetching} failed={Boolean(profiles.error)} emptyText={list.q ? "没有匹配的模型配置" : "尚无模型配置"} renderItem={(profile) => {
        const pricing = formatModelPricing(profile);
        const isDraft = !profile.model || !profile.has_api_key;
        const endpointLabel = profile.base_url || "Provider 内置端点";
        const deleteDisabled = Boolean(profile.enabled) || remove.isPending;
        return <Card key={profile.id} className={`configuration-item-card${profile.enabled ? " configuration-item-card-default" : ""}`} size="small">
          <article aria-label={`模型 ${profile.name}`}>
            <header className="configuration-card-heading">
              <div>
                <h3>{profile.name || "未命名模型"}</h3>
                <p className="mono">{profile.model || "尚未填写模型标识"}</p>
              </div>
              <div className="configuration-card-tags">
                {profile.reasoning_effort && <Tag color="geekblue">推理: {profile.reasoning_effort}</Tag>}
                {isDraft && <Tag color="orange">草稿待补全</Tag>}
                <Tag color={profile.enabled ? "blue" : "default"}>{profile.enabled ? "全局默认" : "非默认"}</Tag>
              </div>
            </header>
            <dl className="configuration-card-facts configuration-card-facts-models">
              <div><dt>Provider</dt><dd>{profile.provider === "dashscope" ? "百炼 / DashScope" : profile.provider}</dd></div>
              <div><dt>输入 / 输出单价</dt><dd title={pricing.title}>{pricing.text}</dd></div>
              <div><dt>项目指定</dt><dd>{usage.isSuccess ? `${usage.data[String(profile.id)] ?? 0} 个项目` : "待确认"}</dd></div>
            </dl>
            <div className="configuration-card-endpoint-bar">
              <span className="configuration-card-endpoint mono" title={endpointLabel}>{endpointLabel}</span>
              <ConnectionCheckStatus token={token} kind="model" modelProfileId={profile.id} />
            </div>
            <footer className="configuration-card-footer configuration-card-footer-models">
              <div className="table-icon-actions">
                <ConnectionChecks compact hideStatus iconOnly iconTooltip="测试连接" targetLabel={profile.name} token={token} kinds={["model"]} modelProfileId={profile.id} enabled={Boolean(profile.model && profile.has_api_key)} />
                <IconAction className="table-icon-btn" label={`编辑 ${profile.name}`} hint="编辑模型" type="text" size="small" icon={<Pencil size={15} />} onClick={() => beginEdit(profile)} />
                <Tooltip title={profile.enabled ? "当前为全局默认" : "设为默认"}>
                  <span>
                    <Button
                      type="text"
                      size="small"
                      className={`table-icon-btn${profile.enabled ? " is-default-star" : ""}`}
                      icon={<Star size={15} fill={profile.enabled ? "currentColor" : "none"} />}
                      aria-label={profile.enabled ? `${profile.name} 当前为全局默认` : `启用 ${profile.name}`}
                      disabled={Boolean(profile.enabled) || activate.isPending}
                      onClick={() => activateProfile(profile)}
                    />
                  </span>
                </Tooltip>
                <Divider type="vertical" className="table-icon-divider" />
                <Tooltip title={profile.enabled ? "全局默认模型不可删除，请先切换其他默认模型" : "删除模型"}>
                  <span>
                    <Button danger={!profile.enabled} type="text" size="small" className="table-icon-btn is-danger" icon={<Trash2 size={15} />} aria-label={`删除 ${profile.name}`} disabled={deleteDisabled} onClick={() => deleteProfile(profile)} />
                  </span>
                </Tooltip>
              </div>
            </footer>
          </article>
        </Card>;
      }} />}
    </section>
    {open && <Modal titleId="model-title" onClose={closeEditor}>
      <div className="modal-heading"><h2 id="model-title">{editing ? `编辑 ${editing.name}` : "新增模型"}</h2><button className="icon-button" type="button" title="关闭" aria-label="关闭" onClick={closeEditor}><X size={19} /></button></div>
      <form className="settings-form hook-form" noValidate onSubmit={submit}><fieldset className="form-fields" disabled={create.isPending || update.isPending}>
        <label>配置名称<Input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="例如：百炼主力模型" /></label>
        <SelectField label="Provider" value={form.provider} onValueChange={(value) => { catalog.reset(); setForm((current) => ({ ...current, provider: value })); }} options={[{ value: "dashscope", label: "百炼 / DashScope" }, { value: "openai", label: "OpenAI" }, { value: "anthropic", label: "Anthropic" }]} />
        <Collapse defaultActiveKey={form.base_url ? ["endpoint"] : []} items={[{ key: "endpoint", label: form.base_url ? "自定义端点（已设置）" : "可选：自定义服务端点", children: <label>Base URL<Input value={form.base_url} onChange={(event) => { catalog.reset(); setForm((current) => ({ ...current, base_url: event.target.value })); }} placeholder="内置 Provider 可留空，OpenAI 兼容服务填写完整 /v1 地址" /></label> }]} />
        <label>API Key<Input.Password autoComplete="new-password" value={form.api_key} onChange={(event) => { catalog.reset(); setForm((current) => ({ ...current, api_key: event.target.value })); }} placeholder={editing ? "留空则保留现有密钥（改端点需重填）" : "填写 API Key（可先留空存草稿）"} /></label>
        <label htmlFor="model-identifier">模型标识
          <Space.Compact style={{ width: "100%" }}>
            <AutoComplete
              id="model-identifier"
              aria-label="模型标识"
              style={{ flex: 1 }}
              value={form.model}
              options={catalogModels.map((model) => ({ value: model, label: model }))}
              filterOption={(input, option) => (option?.value ?? "").toLowerCase().includes(input.toLowerCase())}
              onChange={(value) => setForm((current) => ({ ...current, model: value }))}
              placeholder={catalogModels.length > 0 ? `已获取 ${catalogModels.length} 个模型，可直接选择或输入` : "填写模型标识，或点击右侧自动获取"}
            />
            <Button icon={<RefreshCw size={15} />} loading={catalog.isPending} disabled={(!form.api_key.trim() && !editing?.has_api_key) || catalog.isPending} onClick={() => catalog.mutate({ provider: form.provider, base_url: form.base_url, api_key: form.api_key, profile_id: editing?.id })}>自动获取模型</Button>
          </Space.Compact>
        </label>
        {catalogMatches && catalog.error && <p className="form-error" role="alert">{catalog.error.message}</p>}
        {catalogModels.length > 0 && <p className="form-success" role="status">已获取 {catalogModels.length} 个模型，可在上方输入或下拉选择</p>}
        <label htmlFor="model-reasoning-effort">推理强度
          <Select
            id="model-reasoning-effort"
            aria-label="推理强度"
            style={{ width: "100%" }}
            value={form.reasoning_effort}
            options={REASONING_EFFORT_OPTIONS}
            onChange={(value: ReasoningEffort) => setForm((current) => ({ ...current, reasoning_effort: value }))}
          />
        </label>
        <Collapse items={[{ key: "pricing", label: "可选：费用估算单价", children: <div className="form-fields">
          <SelectField label="计费币种" value={form.price_currency} onValueChange={(value) => setForm((current) => ({ ...current, price_currency: value === "USD" ? "USD" : "CNY" }))} options={[{ value: "CNY", label: "人民币 CNY" }, { value: "USD", label: "美元 USD" }]} />
          <label>输入单价（每百万 Token）<Input type="text" inputMode="decimal" value={form.input_price_per_million} onChange={(event) => setForm((current) => ({ ...current, input_price_per_million: event.target.value }))} placeholder="可选" /></label>
          <label>输出单价（每百万 Token）<Input type="text" inputMode="decimal" value={form.output_price_per_million} onChange={(event) => setForm((current) => ({ ...current, output_price_per_million: event.target.value }))} placeholder="可选" /></label>
        </div> }]} />
        {(create.error || update.error) && <p className="form-error" role="alert">{(create.error || update.error)?.message}</p>}
        <div className="form-actions configuration-save-bar"><Button onClick={closeEditor}>取消</Button><Button type="primary" htmlType="submit" loading={create.isPending || update.isPending}>保存模型</Button></div>
      </fieldset></form>
    </Modal>}
  </div>;
}
