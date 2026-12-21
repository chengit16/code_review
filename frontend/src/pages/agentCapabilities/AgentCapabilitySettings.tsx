/** @description 系统设置中的 Agent 方案、Skill、工具和 MCP 入口。 */

import { useQuery } from "@tanstack/react-query";
import { Alert, App, Button, Card, Collapse, Form, Input, Popover, Select, Space, Tabs, Tag } from "antd";
import { Copy, Plus } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";

import { agentCatalogKey, getAgentCatalog, publishScheme, saveSkill, selectDefaultScheme } from "../../api/agentCapabilities";
import type { AgentCatalog, AgentScheme, AgentSkill } from "../../api/agentCapabilities";
import { apiRequest } from "../../api/client";
import type { Repository } from "../../api/types";
import { PageHeader } from "../../ui/PageHeader";
import { QueryState } from "../../ui/QueryState";
import { AgentEvolutionDashboard } from "./AgentEvolutionDashboard";
import { AgentMcpSettings } from "./AgentMcpSettings";
import { AgentSchemeEditor } from "./AgentSchemeEditor";
import { AgentSchemeTrial } from "./AgentSchemeTrial";
import { AgentShadowSettings } from "./AgentShadowSettings";
import { AgentStepSequence } from "./AgentStepSequence";
import { useCapabilityAction } from "./capabilityActions";
import "./agentCapabilities.css";

const states = { draft: "草稿", published: "已发布", disabled: "已停用" };

function changesFromBasis(scheme: AgentScheme, basis: AgentScheme) {
  const labels = { steps: "执行顺序", skill_ids: "Skill 版本", files: "补查规则", mcp: "MCP 配置" };
  return [...(scheme.name === basis.name ? [] : ["名称"]),
    ...Object.entries(labels).filter(([key]) => {
      const field = key as keyof typeof labels;
      return JSON.stringify(scheme.document[field]) !== JSON.stringify(basis.document[field]);
    }).map(([, label]) => label)];
}

function Schemes({ token, catalog, repositories, actionsHost }: { token: string; catalog: AgentCatalog; repositories: Repository[]; actionsHost?: HTMLElement | null }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [basis, setBasis] = useState<AgentScheme | null | undefined>(undefined);
  const action = useCapabilityAction();
  const { modal } = App.useApp();
  const scheme = catalog.schemes.find((item) => item.id === (selected ?? catalog.default_id));
  const inheriting = repositories.filter((item) => catalog.inheriting_projects.includes(item.id));
  const document = scheme?.document;
  const reference = catalog.schemes.find((item) => item.id === scheme?.basis_id);
  const bound = repositories.filter((item) => catalog.project_bindings[item.id] === scheme?.id);
  const referencedProjects = [
    ...bound.slice(0, 12).map((item) => item.name),
    ...(bound.length > 12 ? [`另有 ${bound.length - 12} 个固定项目`] : []),
    ...(scheme?.id === catalog.default_id ? [`${inheriting.length} 个继承项目`] : []),
  ];

  function change(title: string, perform: () => Promise<void>, content?: React.ReactNode) {
    modal.confirm({
      title, content, okText: "确认", onOk: () => action.mutateAsync(perform),
    });
  }

  const showSchemeActions = Boolean(
    scheme && (
      scheme.state === "draft"
      || (scheme.state === "published" && scheme.id !== catalog.default_id)
      || (scheme.id !== 1 && scheme.id !== catalog.default_id && scheme.state !== "disabled")
    ),
  );

  const headerButtons = <Space wrap className="agent-scheme-toolbar-actions">
    <Button icon={<Plus size={15} />} disabled={basis !== undefined} onClick={() => setBasis(null)}>新建方案</Button>
    <Button type="primary" icon={<Copy size={14} />} disabled={!scheme || basis !== undefined} onClick={() => setBasis(scheme)}>复制为草稿</Button>
  </Space>;
  const scopeLinkLabel = scheme?.id === catalog.default_id
    ? `${inheriting.length} 个继承项目`
    : bound.length > 0 ? `${bound.length} 个固定项目` : "暂无引用项目";

  return <div className="agent-settings-stack">
    {actionsHost ? createPortal(headerButtons, actionsHost) : <div className="agent-scheme-toolbar-fallback">{headerButtons}</div>}
    {basis !== undefined && <AgentSchemeEditor token={token} catalog={catalog} basis={basis}
      onSaved={(id) => { setSelected(id); setBasis(undefined); }} onCancel={() => setBasis(undefined)} />}
    {scheme && document && <Card size="small" className="agent-scheme-card">
      <div className="agent-scheme-head-bar">
        <div className="agent-scheme-head-left">
          <Select id="agent-scheme-version" aria-label="方案版本" value={scheme?.id} onChange={setSelected} className="agent-scheme-select"
            showSearch={{ optionFilterProp: "label" }}
            options={catalog.schemes.map((item) => ({ value: item.id,
              label: `#${item.id} · ${item.name}` }))} />
          {scheme.id === catalog.default_id && <Tag color="blue" className="agent-scheme-default-tag">平台默认</Tag>}
          <span className={`agent-state-dot is-${scheme.state}`}>{states[scheme.state]}</span>
        </div>
        <Popover
          trigger={["click", "hover"]}
          placement="bottomRight"
          content={<dl className="agent-scheme-popover-facts">
            <div><dt>引用项目</dt><dd>{referencedProjects.join("、") || "暂无引用"}</dd></div>
            <div><dt>创建人</dt><dd>{scheme.actor}</dd></div>
            {reference && <div><dt>相对来源版本</dt><dd>#{reference.id} · {changesFromBasis(scheme, reference).join("、") || "配置相同"}</dd></div>}
          </dl>}
        >
          <button type="button" className="agent-scheme-scope-link">{scopeLinkLabel} ›</button>
        </Popover>
      </div>
      <div className="agent-scheme-flow">
        <h3>执行顺序</h3>
        <AgentStepSequence steps={document.steps} variant="steps" />
      </div>
      <div className="agent-scheme-capabilities agent-scheme-capabilities-box">
        <div><span>Skill</span>{document.skill_ids.length
          ? <ul>{document.skill_ids.map((id) => <li key={id}>#{id} {catalog.skills.find((skill) => skill.id === id)?.name}</li>)}</ul> : <span className="agent-empty-value">未配置</span>}</div>
        <div><span>补查文件</span>{document.files.length
          ? <ul>{document.files.map((item, index) => <li key={index}>{item.pattern} → {item.path}</li>)}</ul> : <span className="agent-empty-value">未配置</span>}</div>
        <div><span>MCP</span>{document.mcp ? <strong>服务 #{document.mcp.service_id} · {document.mcp.tool}</strong> : <span className="agent-empty-value">未配置</span>}</div>
      </div>
      {showSchemeActions && <Space wrap className="agent-editor-actions">
        {scheme.state === "draft" && <Button type="primary" loading={action.isPending}
          onClick={() => change(`发布方案 #${scheme.id}？`, () => publishScheme(token, scheme.id, true))}>发布方案</Button>}
        {scheme.state === "published" && scheme.id !== catalog.default_id &&
          <Button onClick={() => change("设为平台默认方案？", () => selectDefaultScheme(token, scheme.id, catalog.default_id),
            <div><p>{catalog.inheriting_projects.length} 个继承项目的后续运行将采用此版本。</p>
              <p className="agent-break">{inheriting.slice(0, 20).map((item) => item.name).join("、")}{inheriting.length > 20 ? "…" : ""}</p></div>)}>设为平台默认</Button>}
        {scheme.id !== 1 && scheme.id !== catalog.default_id && scheme.state !== "disabled" && <Button danger
          onClick={() => change(`停用方案 #${scheme.id}？`, () => publishScheme(token, scheme.id, false),
            "使用这个版本的项目需要切换方案才能开始新的运行。")}>停用方案</Button>}
      </Space>}
    </Card>}
    {scheme && scheme.state !== "disabled" && <AgentSchemeTrial key={scheme.id} token={token} schemeId={scheme.id} />}
  </div>;
}

function Skills({ token, skills }: { token: string; skills: AgentSkill[] }) {
  const [form] = Form.useForm();
  const action = useCapabilityAction();
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  function edit(skill?: AgentSkill) {
    form.resetFields();
    if (skill) form.setFieldsValue({ name: skill.name, pattern: skill.pattern, body: skill.body });
    setEditing(true);
  }
  // 按同名聚合 Skill，默认仅展示最新版本，历史版本按需展开，避免列表无限膨胀。
  const grouped = new Map<string, AgentSkill[]>();
  for (const item of [...skills].sort((left, right) => right.id - left.id)) {
    const bucket = grouped.get(item.name) ?? [];
    bucket.push(item);
    grouped.set(item.name, bucket);
  }
  const allGroups = [...grouped.values()];
  const keyword = query.trim().toLowerCase();
  const groups = keyword
    ? allGroups.filter(([latest]) => `${latest.name} ${latest.pattern} ${latest.body}`.toLowerCase().includes(keyword))
    : allGroups;
  return <div className="agent-settings-stack">
    <div className="agent-settings-list-heading">
      <span>{allGroups.length} 项 Skill（共 {skills.length} 个版本）</span>
      <div className="agent-skill-toolbar-right">
        <Input.Search
          allowClear
          aria-label="搜索 Skill"
          placeholder="搜索名称、匹配式或检查步骤"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="agent-skill-search"
        />
        <Button type="primary" onClick={() => edit()}>新建 Skill</Button>
      </div>
    </div>
    <Card size="small" title="新建 / 复制 Skill" hidden={!editing}>
      <Form form={form} layout="vertical" disabled={action.isPending} onFinish={(values) => action.mutate(async () => {
        await saveSkill(token, values);
        form.resetFields();
        setEditing(false);
      })}>
        <Form.Item name="name" label="Skill 名称" rules={[{ required: true, message: "请填写名称" }]}><Input maxLength={100} /></Form.Item>
        <Form.Item name="pattern" label="适用文件匹配式" rules={[{ required: true, message: "请填写匹配式" }]}
          extra="使用 * 和 ? 匹配仓库相对路径，例如 *.tsx。">
          <Input placeholder="*.tsx" maxLength={240} />
        </Form.Item>
        <Form.Item name="body" label="检查步骤" rules={[{ required: true, message: "请填写检查步骤" }]}>
          <Input.TextArea autoSize={{ minRows: 4, maxRows: 12 }} maxLength={4000} showCount />
        </Form.Item>
        <Space wrap><Button type="primary" htmlType="submit" loading={action.isPending}>发布 Skill 版本</Button>
          <Button onClick={() => { form.resetFields(); setEditing(false); }}>取消</Button></Space>
      </Form>
    </Card>
    {groups.map(([latest, ...history]) => <Card className="agent-skill-card" key={latest.id} size="small"
      title={<span className="agent-skill-title-row"><span>#{latest.id} · {latest.name}</span><Tag className="mono">{latest.pattern}</Tag></span>}
      extra={<Button size="small" onClick={() => edit(latest)}>复制为新版本</Button>}>
      <Collapse size="small" ghost className="agent-skill-collapse" items={[
        { key: "body", label: "查看检查步骤", children: <p className="agent-skill-body">{latest.body}</p> },
        ...(history.length > 0 ? [{
          key: "history",
          label: `历史版本（${history.length}）`,
          children: <Space orientation="vertical" size="small" style={{ width: "100%" }}>
            {history.map((old) => <div key={old.id} className="agent-settings-list-heading">
              <span>#{old.id} · <Tag className="mono">{old.pattern}</Tag></span>
              <Button size="small" type="link" onClick={() => edit(old)}>基于此版新建</Button>
            </div>)}
          </Space>,
        }] : []),
      ]} />
    </Card>)}
    {groups.length === 0 && skills.length > 0 && !editing && <Alert type="info" title="没有匹配的 Skill" />}
    {skills.length === 0 && !editing && <Alert type="info" title="尚未发布 Skill" />}
  </div>;
}

/** 独立自建 Agent 工作台；将方案与全量影子合并、Skill 与 MCP 收拢为能力库，消除多层嵌套页签。 */
export function AgentCapabilitySettings({ token, embedded = false }: {
  /** 内存管理会话。 */ token: string;
  /** 嵌入态不渲染独立页头。 */ embedded?: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const [actionsHost, setActionsHost] = useState<HTMLDivElement | null>(null);
  const catalog = useQuery({ queryKey: agentCatalogKey, queryFn: ({ signal }) => getAgentCatalog(token, signal) });
  const repositories = useQuery({ queryKey: ["repositories"],
    queryFn: ({ signal }) => apiRequest<Repository[]>(token, "/api/repositories", { signal }) });
  const section = params.get("tab") ?? params.get("agent_section");
  const activeTab =
    section === "evolution"
      ? "evolution"
      : section === "capabilities" || section === "skills" || section === "mcp"
        ? "capabilities"
        : "schemes";
  return <div className={embedded ? "agent-capability-settings" : "page agent-capability-page agent-capability-settings"}>
    {!embedded && <PageHeader title="自建 Agent" actions={<div ref={setActionsHost} />} />}
    <QueryState loading={catalog.isPending || repositories.isPending} error={catalog.error ?? repositories.error}
      onRetry={() => { void catalog.refetch(); void repositories.refetch(); }} />
    {catalog.data && repositories.data && <Tabs size="small" activeKey={activeTab}
      onChange={(key) => setParams((current) => {
        const next = new URLSearchParams(current);
        next.delete("agent_section");
        if (key === "schemes") next.delete("tab");
        else next.set("tab", key);
        return next;
      }, { preventScrollReset: true })} items={[
      {
        key: "schemes",
        label: "评审方案",
        children: <div className="agent-settings-stack agent-tab-sections agent-scheme-layout">
          <Schemes token={token} catalog={catalog.data} repositories={repositories.data} actionsHost={embedded ? null : actionsHost} />
          <section className="agent-subsection agent-shadow-aside" aria-label="全量影子与自动进化策略">
            <AgentShadowSettings token={token} />
          </section>
        </div>,
      },
      {
        key: "capabilities",
        label: "能力库",
        children: <div className="agent-settings-stack agent-tab-sections">
          <section className="agent-subsection" aria-label="Skill 规则库">
            <div className="agent-subsection-head"><h2>Skill</h2></div>
            <Skills token={token} skills={catalog.data.skills} />
          </section>
          <section className="agent-subsection" aria-label="MCP 服务">
            <div className="agent-subsection-head"><h2>MCP 服务</h2></div>
            <AgentMcpSettings token={token} services={catalog.data.services}
              repositories={repositories.data} onDiscovered={() => void catalog.refetch()} />
          </section>
        </div>,
      },
      { key: "evolution", label: "追平度与进化", children: <AgentEvolutionDashboard token={token} /> },
    ]} />}
  </div>;
}
