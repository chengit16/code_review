/** @description 管理 OCR 模型配置与连接测试；密钥只留在编辑草稿，启用约束和写入授权由服务端执行。 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AutoComplete, Button, Card, Collapse, Input, Space, Tag } from "antd";
import { Plus, RefreshCw, X } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";

import { apiRequest } from "../api/client";
import type { ModelConfiguration } from "../api/types";
import { ConnectionChecks } from "../ui/ConnectionChecks";
import { ConfigurationCards } from "../ui/ConfigurationCards";
import { ListSearch, ListStatusNav } from "../ui/ListControls";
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
}

const initial: ModelForm = { name: "", provider: "dashscope", model: "", base_url: "", api_key: "", price_currency: "CNY", input_price_per_million: "", output_price_per_million: "" };

/** 维护模型配置与连接测试；密钥仅保留在当前编辑表单。 */
export function SettingsPage({ token, embedded = false }: {
  /** 内存中的管理口令。 */ token: string;
  /** 嵌入系统设置时省略独立页面留白；服务端仍负责授权。 */ embedded?: boolean;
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
    mutationFn: (input: ModelForm) => apiRequest<ModelConfiguration>(token, "/api/model-profiles", { method: "POST", body: JSON.stringify({ ...input, input_price_per_million: input.input_price_per_million || null, output_price_per_million: input.output_price_per_million || null }) }),
    onSuccess: () => { setOpen(false); setForm(initial); setFeedback("模型已保存；请测试此配置，再按需设为全局默认"); refresh(); },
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
    const draft: ModelForm = { name: profile.name, provider: profile.provider, model: profile.model, base_url: profile.base_url, api_key: "", price_currency: profile.price_currency, input_price_per_million: profile.input_price_per_million ?? "", output_price_per_million: profile.output_price_per_million ?? "" };
    setBaseline(draft);
    setForm(draft);
    create.reset();
    update.reset();
    setOpen(true);
  }
  const list = useLocalList(profiles.error ? undefined : profiles.data, (item) => `${item.name} ${item.model} ${item.provider} ${item.base_url}`, (item) => item.enabled ? "enabled" : "disabled", "model_");
  return <div className={`configuration-list-page ${embedded ? "settings-content" : "page"}`}>
    <PageHeader headingLevel={embedded ? 2 : 1} title="评审模型" actions={<Button type="primary" icon={<Plus size={17} />} onClick={() => { setEditing(null); setBaseline(initial); setForm(initial); create.reset(); update.reset(); catalog.reset(); setOpen(true); }}>新增模型</Button>} />
    <UnsavedChangesGuard dirty={dirty} />
    {feedback && <p className="form-success" role="status">{feedback}</p>}
    {(activate.error || remove.error) && <p className="form-error" role="alert">{(activate.error || remove.error)?.message}</p>}
    <QueryState loading={profiles.isLoading} error={profiles.error} />
    <section className="configuration-catalog" aria-label="模型配置">
      <div className="list-toolbar"><ListSearch key={list.q} label="搜索配置" value={list.q} onSearch={(value) => list.update("q", value)} /></div>
      <ListStatusNav value={list.status} labels={{ all: "全部", enabled: "全局默认", disabled: "非默认" }} counts={list.counts} onChange={(value) => list.update("status", value)} />
      <ConfigurationCards label="模型配置列表" list={list} loading={profiles.isFetching} failed={Boolean(profiles.error)} emptyText={list.q ? "没有匹配的模型配置" : "尚无模型配置"} renderItem={(profile) => <Card key={profile.id} className="configuration-item-card" size="small">
        <article aria-label={`模型 ${profile.name}`}>
          <header className="configuration-card-heading"><div><h3>{profile.name || "未命名模型"}</h3><p className="mono">{profile.model || "尚未填写模型标识"}</p></div><Tag color={profile.enabled ? "blue" : "default"}>{profile.enabled ? "全局默认" : "非默认"}</Tag></header>
          <dl className="configuration-card-facts"><div><dt>Provider</dt><dd>{profile.provider === "dashscope" ? "百练 / DashScope" : profile.provider}</dd></div><div><dt>项目使用</dt><dd>{usage.isSuccess ? `${usage.data[String(profile.id)] ?? 0} 个项目指定` : "项目使用情况待确认"}</dd></div><div><dt>配置状态</dt><dd>{!profile.model || !profile.has_api_key ? "草稿待补全" : "配置完整"}</dd></div></dl>
          <details className="configuration-card-details"><summary>端点与计价</summary><p>端点：{profile.base_url || "Provider 内置端点"}</p><p>输入 {profile.input_price_per_million ?? "未知"} / 输出 {profile.output_price_per_million ?? "未知"}（{profile.price_currency} / 百万 Token）</p><small>价格未配置不按零计算。</small></details>
          <footer className="configuration-card-footer"><div className="configuration-card-check"><ConnectionChecks compact token={token} kinds={["model"]} modelProfileId={profile.id} enabled={Boolean(profile.model && profile.has_api_key)} /></div>
          <div className="configuration-card-actions">{!profile.enabled && <Button type="text" aria-label={`启用 ${profile.name}`} disabled={activate.isPending} onClick={() => activate.mutate(profile.id)}>设为默认</Button>}<Button type="text" aria-label={`编辑 ${profile.name}`} onClick={() => beginEdit(profile)}>编辑</Button><Button danger type="text" aria-label={`删除 ${profile.name}`} disabled={Boolean(profile.enabled) || remove.isPending} onClick={() => { if (window.confirm(`确定删除模型“${profile.name}”？`)) remove.mutate(profile.id); }}>删除</Button></div></footer>
        </article>
      </Card>} />
    </section>
    {open && <Modal titleId="model-title" onClose={closeEditor}>
      <div className="modal-heading"><h2 id="model-title">{editing ? `编辑 ${editing.name}` : "新增模型"}</h2><button className="icon-button" type="button" title="关闭" aria-label="关闭" onClick={closeEditor}><X size={19} /></button></div>
      <form className="settings-form hook-form" noValidate onSubmit={submit}><fieldset className="form-fields" disabled={create.isPending || update.isPending}>
        <label>配置名称<Input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="例如：百练主力模型" /></label>
        <SelectField label="Provider" value={form.provider} onValueChange={(value) => { catalog.reset(); setForm((current) => ({ ...current, provider: value })); }} options={[{ value: "dashscope", label: "百练 / DashScope" }, { value: "openai", label: "OpenAI" }, { value: "anthropic", label: "Anthropic" }]} />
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
