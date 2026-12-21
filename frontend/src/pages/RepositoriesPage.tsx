/** @description 同页维护 GitLab 项目、Webhook 与评审开关；飞书和模型配置独立。 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, Checkbox, Divider, Drawer, Select, Switch, Tag, Tooltip } from "antd";
import type { TableColumnsType } from "antd";
import { Check, ChevronDown, ChevronUp, ClipboardList, Copy, GitBranch, HelpCircle, Info, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { flushSync } from "react-dom";
import { UNSAFE_DataRouterContext, useSearchParams } from "react-router-dom";

import { apiRequest } from "../api/client";
import type { NotificationTarget, Repository, RepositoryInput, RepositoryUpdateInput } from "../api/types";
import { RepositoryCreateForm } from "./RepositoryCreateForm";
import { IconAction } from "../ui/IconAction";
import { ListSearch, ListStatusNav, ListSelect } from "../ui/ListControls";
import { ListTable as Table } from "../ui/ListTable";
import { Modal } from "../ui/Modal";
import { PageHeader } from "../ui/PageHeader";
import { QueryState } from "../ui/QueryState";
import { ReadFeedback } from "../ui/ReadFeedback";
import { RouteButton } from "../ui/RouteButton";
import { confirmDiscard, UnsavedChangesGuard } from "../ui/UnsavedChangesGuard";
import { copyText } from "../ui/clipboard";
import { formatTime } from "../ui/format";
import type { DraftStatus } from "../ui/useConfigurationDraft";
import { useLocalList } from "../ui/useLocalList";

import { GitLabPublicationSetting } from "./GitLabPublicationSetting";
import { RepositoryConnectionFields } from "./RepositoryConnectionFields";
import { PremergeSetting } from "./PremergeSetting";
import { ProjectReviewLimits } from "./ProjectReviewLimits";
import { ProjectAgentSettings } from "./agentCapabilities/ProjectAgentSettings";
import { RepositoryDiagnosis } from "./RepositoryDiagnosis";
import { WebhookTokenCell } from "./WebhookTokenCell";
import "../styles/repository-publication.css";

function editContent(value: RepositoryUpdateInput) {
  return JSON.stringify(Object.fromEntries(Object.entries(value).filter(([key]) => key !== "query_session_id").sort(([left], [right]) => left.localeCompare(right))));
}

interface Readiness { repository_id: number; status: "ready" | "needs_check" | "paused"; git: string; gitlab: string; config_revision_id: number | null }
type RepositoryEditSection = "connection" | "review" | "agent" | "publication" | "diagnosis";

const initial: RepositoryInput = {
  name: "", gitlab_url: "", project_id: 0, remote_url: "", target_branch: "", target_branches: [],
  path_with_namespace: "", gitlab_token: "", enable_merge_requests: false,
  enable_default_branch_pushes: true, premerge_enabled: true, auth_kind: "secret",
};

/** 保存项目接入配置，密钥提交成功后立即从表单内存清除。 */
export function RepositoriesPage({ token }: { /** 内存中的管理口令。 */ token: string }) {
  const editorBody = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const hasDataRouter = Boolean(useContext(UNSAFE_DataRouterContext));
  const query = useQuery({ queryKey: ["repositories"], queryFn: () => apiRequest<Repository[]>(token, "/api/repositories") });
  const targets = useQuery({ queryKey: ["notification-targets"], queryFn: () => apiRequest<NotificationTarget[]>(token, "/api/notification-targets") });
  const readiness = useQuery({ queryKey: ["repository-readiness"], queryFn: () => apiRequest<Readiness[]>(token, "/api/repository-readiness"), refetchInterval: 10000 });
  const [open, setOpen] = useState(false);
  const [draftVersion, setDraftVersion] = useState(0);
  const [listParams, setListParams] = useSearchParams();
  const [form, setForm] = useState<RepositoryInput>(initial);
  const [editing, setEditing] = useState<Repository | null>(null);
  const [editForm, setEditForm] = useState<RepositoryUpdateInput>({});
  const [editSection, setEditSection] = useState<RepositoryEditSection>("connection");
  const [editBaseline, setEditBaseline] = useState("");
  const [reviewStatus, setReviewStatus] = useState<DraftStatus>({ dirty: false, pending: false });
  const [premergeStatus, setPremergeStatus] = useState<DraftStatus>({ dirty: false, pending: false });
  const [publicationStatus, setPublicationStatus] = useState<DraftStatus>({ dirty: false, pending: false });
  const [agentStatus, setAgentStatus] = useState<DraftStatus>({ dirty: false, pending: false });
  const connectionDirty = Boolean(editing) && editContent(editForm) !== editBaseline;
  const editDirty = Boolean(editing) && (connectionDirty || reviewStatus.dirty || premergeStatus.dirty || publicationStatus.dirty || agentStatus.dirty);
  const [feedback, setFeedback] = useState("");
  const [callbackCopied, setCallbackCopied] = useState(false);
  const [callbackGuideOpen, setCallbackGuideOpen] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [tokenRevision, setTokenRevision] = useState(0);
  const callbackUrl = query.data?.[0]?.webhook_url;
  const mutation = useMutation({
    mutationFn: async (input: RepositoryInput) => {
      // 预检是只读操作；成功后仍由正式保存路径重新校验并原子写入。
      await apiRequest(token, "/api/repositories/preflight", { method: "POST", body: JSON.stringify(input) });
      return apiRequest<Repository>(token, "/api/repositories", { method: "POST", body: JSON.stringify(input) });
    },
    onSuccess: (result) => {
      // 保存成功先同步清除创建草稿，防止旧离开保护拦截进入已保存项目。
      flushSync(() => { setForm(initial); setOpen(false); setFeedback("仓库已保存，请继续配置 Webhook 并验证连接。"); });
      const next = new URLSearchParams(listParams); next.set("repository", String(result.id)); next.set("section", "connection"); setListParams(next);
      void queryClient.invalidateQueries({ queryKey: ["repositories"] });
    },
  });
  const update = useMutation({
    mutationFn: async ({ id, input }: { id: number; input: RepositoryUpdateInput }) => {
      if (!editing) throw new Error("项目不存在");
      await apiRequest(token, `/api/repositories/preflight?repository_id=${id}`, { method: "POST", body: JSON.stringify({
        name: input.name ?? editing.name, gitlab_url: input.gitlab_url ?? editing.gitlab_url,
        project_id: input.project_id ?? editing.project_id,
        remote_url: input.remote_url ?? editing.remote_url,
        path_with_namespace: input.path_with_namespace ?? editing.path_with_namespace,
        target_branch: input.target_branches?.[0] ?? input.target_branch ?? editing.target_branch,
        target_branches: input.target_branches ?? editing.target_branches ?? [editing.target_branch],
        auth_kind: input.auth_kind ?? editing.auth_kind,
        webhook_token: input.webhook_token || undefined,
        gitlab_token: input.gitlab_token || undefined,
        feishu_target_id: input.feishu_target_id ?? undefined,
        enable_merge_requests: input.enable_merge_requests ?? Boolean(editing.enable_merge_requests),
        enable_default_branch_pushes: input.enable_default_branch_pushes ?? Boolean(editing.enable_default_branch_pushes),
      }) });
      return apiRequest<Repository>(token, `/api/repositories/${id}`, { method: "POST", body: JSON.stringify(input) });
    },
    onSuccess: (result, { input }) => {
      // 仅更新基础配置基线并清除已提交密钥，其他页签草稿继续保留。
      if (input.webhook_token || input.auth_kind !== editing?.auth_kind) setTokenRevision((current) => current + 1);
      const saved = { ...input }; delete saved.gitlab_token; delete saved.webhook_token; delete saved.query_session_id;
      setEditing(result); setEditForm(saved); setEditBaseline(editContent(saved));
      void queryClient.invalidateQueries({ queryKey: ["repositories"] });
      void queryClient.invalidateQueries({ queryKey: ["repository-readiness"] });
      void queryClient.invalidateQueries({ queryKey: ["premerge-setting", result.id] });
      void queryClient.invalidateQueries({ queryKey: ["effective-configuration"] });
    },
  });
  const rotate = useMutation({
    mutationFn: (id: number) => apiRequest<{ status: string }>(token, `/api/repositories/${id}/webhook-token/rotate`, { method: "POST" }),
    onSuccess: () => {
      setTokenRevision((current) => current + 1);
      void queryClient.invalidateQueries({ queryKey: ["repositories"] });
    },
  });
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: number; name: string; enabled: boolean }) => apiRequest<Repository>(token, `/api/repositories/${id}`, { method: "POST", body: JSON.stringify({ enabled }) }),
    onSuccess: (_result, { name, enabled }) => {
      setFeedback(enabled ? `已启用 ${name} 的 Webhook 接收` : `已暂停 ${name} 的 Webhook 接收`);
      void queryClient.invalidateQueries({ queryKey: ["repositories"] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: number) => apiRequest<{ status: string }>(token, `/api/repositories/${id}`, { method: "DELETE" }),
    onSuccess: (_result, repositoryId) => {
      setFeedback("项目配置及关联记录已删除");
      queryClient.setQueryData<Repository[]>(["repositories"], (current) =>
        current?.filter((repository) => repository.id !== repositoryId),
      );
      for (const queryKey of ["repositories", "jobs", "connection-checks"]) {
        void queryClient.invalidateQueries({ queryKey: [queryKey] });
      }
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const clone = new URL(form.remote_url);
      mutation.mutate({ ...form, target_branch: form.target_branches?.[0] ?? form.target_branch, enable_merge_requests: false, gitlab_url: clone.origin, auth_kind: "secret" });
    } catch {
      setFeedback("Clone URL 必须是完整的 HTTPS 地址");
    }
  }

  function field<K extends keyof RepositoryInput>(key: K, value: RepositoryInput[K]) {
    setDraftVersion((value) => value + 1);
    setForm((current) => ({ ...current, [key]: value, ...(["remote_url", "gitlab_token"].includes(key) ? { query_session_id: undefined } : {}) }));
  }

  const resetUpdate = update.reset, resetRotate = rotate.reset;
  const loadEditor = useCallback((repo: Repository) => {
    setEditing(repo);
    setEditSection("connection");
    setReviewStatus({ dirty: false, pending: false }); setPremergeStatus({ dirty: false, pending: false });
    setAgentStatus({ dirty: false, pending: false });
    const next = {
      name: repo.name,
      gitlab_url: repo.gitlab_url,
      project_id: repo.project_id,
      remote_url: repo.remote_url,
      path_with_namespace: repo.path_with_namespace,
      target_branch: repo.target_branch,
      target_branches: repo.target_branches ?? [repo.target_branch],
      auth_kind: repo.auth_kind,
      feishu_target_id: repo.feishu_target_id,
      enable_merge_requests: false,
      enable_default_branch_pushes: Boolean(repo.enable_default_branch_pushes),
      premerge_enabled: Boolean(repo.premerge_enabled),
    };
    setEditForm(next); setEditBaseline(editContent(next));
    resetUpdate();
    resetRotate();
  }, [resetUpdate, resetRotate]);

  function beginEdit(repo: Repository, section = "connection") { const next = new URLSearchParams(listParams); next.set("repository", String(repo.id)); next.set("section", section); setListParams(next); }
  const targetId = Number(listParams.get("repository"));
  const targetSection = listParams.get("section");
  useEffect(() => {
    const repo = query.data?.find((item) => item.id === targetId);
    if (repo && editing?.id !== repo.id) loadEditor(repo);
    if (!targetId && editing) { setEditing(null); setEditForm({}); }
    if (["connection", "review", "agent", "publication", "diagnosis"].includes(targetSection ?? "")) setEditSection(targetSection as RepositoryEditSection);
  }, [targetId, targetSection, query.data, editing, loadEditor]);
  function selectSection(section: RepositoryEditSection) { const next = new URLSearchParams(listParams); next.set("section", section); setListParams(next, { replace: true }); }

  useLayoutEffect(() => { if (editorBody.current) editorBody.current.scrollTop = 0; }, [editSection, editing?.id]);

  const editPending = update.isPending || reviewStatus.pending || premergeStatus.pending || publicationStatus.pending || agentStatus.pending;
  function closeAdd() { if (!mutation.isPending && confirmDiscard(JSON.stringify(form) !== JSON.stringify(initial))) { setOpen(false); setForm(initial); } }
  function closeEditor() { if (editPending || (!hasDataRouter && !confirmDiscard(editDirty))) return; const next = new URLSearchParams(listParams); next.delete("repository"); next.delete("section"); setListParams(next); }

  function submitEdit(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const input = { ...editForm, target_branch: editForm.target_branches?.[0] ?? editForm.target_branch, enable_merge_requests: false };
    if (!input.target_branches?.length) { setFeedback("请至少选择一个目标分支"); return; }
    const connectionChanged = input.remote_url !== editing.remote_url || Boolean(input.gitlab_token) || JSON.stringify(input.target_branches) !== JSON.stringify(editing.target_branches ?? [editing.target_branch]);
    if (!connectionChanged) delete input.query_session_id;
    else if (!input.query_session_id) { setFeedback("请等待仓库识别与分支查询完成后保存"); return; }
    if (!input.gitlab_token) delete input.gitlab_token;
    if (!input.webhook_token) delete input.webhook_token;
    update.mutate({ id: editing.id, input });
  }

  async function copyCallback(url: string) {
    setCopyError(""); setCallbackCopied(false);
    try { await copyText(url); setCallbackCopied(true); }
    catch { setCopyError("复制失败，请手动选择回调地址"); }
  }

  function rotateToken(repo: Repository) {
    if (!window.confirm(`确定重新生成“${repo.name}”的 Webhook Secret？需同时更新 GitLab Webhook。`)) return;
    rotate.mutate(repo.id);
  }

  function deleteRepository(repo: Repository) {
    if (!window.confirm(`确定删除项目配置“${repo.name}”？关联事件、评审和通知记录也会删除。`)) return;
    setFeedback("");
    remove.reset();
    remove.mutate(repo.id);
  }

  const readinessFilter = listParams.get("repo_readiness") ?? "all";
  const targetFilter = listParams.get("repo_target") ?? "all";
  const getReadiness = (id: number) => !readiness.isSuccess || readiness.error ? "unknown" : readiness.data.find((item) => item.repository_id === id)?.status ?? "unknown";
  const scoped = query.error ? undefined : query.data?.filter((item) => (readinessFilter === "all" || getReadiness(item.id) === readinessFilter) && (targetFilter === "all" || (targetFilter === "none" ? item.feishu_target_id == null : String(item.feishu_target_id) === targetFilter)));
  const list = useLocalList(scoped, (item) => `${item.name} ${item.path_with_namespace} ${item.project_id}`, (item) => item.enabled ? "enabled" : "disabled", "repo_");
  const [info, setInfo] = useState<Repository | null>(null);
  const repositoryColumns: TableColumnsType<Repository> = [
    { title: "仓库", key: "name", width: "16%", ellipsis: { showTitle: true }, render: (_, repo) => <strong>{repo.name}</strong> },
    { title: "分支", key: "branch", width: "13%", render: (_, repo) => {
      const branches = (repo.target_branches ?? [repo.target_branch]).join("、");
      return <span className="repository-branch-pill mono" title={branches}><GitBranch size={12} aria-hidden="true" /><span>{branches}</span></span>;
    } },
    { title: "连接验证", key: "readiness", width: "13%", render: (_: unknown, repo) => { const result = !readiness.error ? readiness.data?.find((item) => item.repository_id === repo.id) : undefined; const label = readiness.isSuccess && !readiness.error ? result ? ({ ready: "已验证", needs_check: "待重新测试", paused: "已暂停" } as Record<string, string>)[result.status] : "接入状态未知" : "接入状态待确认"; const dotTone = result?.status === "ready" ? "is-ready" : result?.status === "needs_check" ? "is-warn" : "is-muted"; return <div className="repository-readiness-cell"><span className={`repository-dot-status ${dotTone}`}>{label}</span>{result?.status === "needs_check" && <Button type="link" size="small" className="repository-diagnosis-link" onClick={() => beginEdit(repo, "diagnosis")}>接入诊断 →</Button>}</div>; } },
    { title: "评审触发", key: "triggers", width: "16%", render: (_: unknown, repo) => {
      const premerge = Boolean(repo.premerge_enabled);
      const push = Boolean(repo.enable_default_branch_pushes);
      if (!premerge && !push) return <span className="repository-muted-cell">未启用</span>;
      return <div className="repository-trigger-tags">
        {premerge && <Tag color="blue">合并前 MR</Tag>}
        {push && <Tag>Push</Tag>}
      </div>;
    } },
    { title: "飞书通道", key: "feishu", width: "14%", render: (_: unknown, repo) => repo.feishu_target_id == null ? <span className="repository-muted-cell">未配置</span> : !targets.isSuccess ? "飞书配置待确认" : targets.data.find((target) => target.id === repo.feishu_target_id)?.name ?? "关联通道不存在，请核对" },
    {
      title: <span className="repository-switch-th">Webhook 接收 <Tooltip title="关闭后将暂停接收该仓库的全部 MR 与 Push Webhook 事件"><HelpCircle size={14} className="repository-hint-icon" aria-label="Webhook 接收说明" /></Tooltip></span>,
      dataIndex: "enabled", key: "enabled", width: "15%",
      render: (enabled: number, repo) => <div className="repository-switch-status"><Switch checked={Boolean(enabled)} disabled={toggle.isPending} onChange={(checked) => toggle.mutate({ id: repo.id, name: repo.name, enabled: checked })} aria-label={`${repo.name} 接收 webhook`} /><span>{enabled ? "已启用" : "已暂停"}</span></div>,
    },
    {
      title: "操作", key: "actions", width: 132,
      render: (_: unknown, repo) => <div className="table-icon-actions">
        <IconAction className="table-icon-btn" label={`编辑 ${repo.name}`} hint="编辑仓库" type="text" size="small" icon={<Pencil size={15} />} onClick={() => beginEdit(repo)} />
        <IconAction className="table-icon-btn" label={`查看 ${repo.name} 接入信息`} hint="接入信息" type="text" size="small" icon={<Info size={15} />} onClick={() => setInfo(repo)} />
        <Divider type="vertical" className="table-icon-divider" />
        <Tooltip title="删除仓库">
          <span>
            <Button type="text" size="small" danger className="table-icon-btn is-danger" icon={<Trash2 size={15} />} aria-label={`删除 ${repo.name}`} disabled={remove.isPending} onClick={() => deleteRepository(repo)} />
          </span>
        </Tooltip>
      </div>,
    },
  ];

  return <div className="page"><UnsavedChangesGuard preserveSearchKeys={["section"]} dirty={editDirty || (open && JSON.stringify(form) !== JSON.stringify(initial))} /><PageHeader title="项目配置" actions={
    <div className="row-actions"><RouteButton to="/onboarding" icon={<ClipboardList size={15} />}>接入清单</RouteButton><Button type="primary" icon={<Plus size={17} />} onClick={() => setOpen(true)}>添加仓库</Button></div>
  } /><QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} />
    <ReadFeedback name="接入状态" loading={readiness.isPending} error={readiness.error} onRetry={() => void readiness.refetch()} />
    <ReadFeedback name="飞书配置" loading={targets.isPending} error={targets.error} onRetry={() => void targets.refetch()} />{!query.isLoading && !query.error && <>
    {callbackUrl && <section className="repository-callback-panel repository-callback-compact" aria-label="GitLab Webhook 接入地址">
      <div className="repository-callback-row">
        <span className="repository-callback-label">GitLab 回调地址</span>
        <code className="repository-callback-url mono" title={callbackUrl}>{callbackUrl}</code>
        <Button type="link" size="small" className="repository-callback-copy" icon={callbackCopied ? <Check size={14} /> : <Copy size={14} />} onClick={() => void copyCallback(callbackUrl)}>{callbackCopied ? "已复制" : "复制地址"}</Button>
        <div className="repository-callback-actions">
          <Button type="link" size="small" icon={callbackGuideOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />} iconPlacement="end" aria-expanded={callbackGuideOpen} onClick={() => setCallbackGuideOpen((openState) => !openState)}>{callbackGuideOpen ? "收起指引" : "配置指引"}</Button>
        </div>
      </div>
      {copyError && <p className="form-error" role="alert">{copyError}</p>}
      {callbackGuideOpen && <p className="repository-callback-guide">在 GitLab → Settings → Webhooks 填入上方地址；勾选 Merge request events 接收合并前评审，勾选 Push events 接收目标分支变更。</p>}
    </section>}

    <Card className="repository-table-card" size="small" aria-label="已接入仓库">
      <div className="repository-unified-toolbar">
        <ListStatusNav value={list.status} labels={{ all: "全部", enabled: "接收已启用", disabled: "接收已暂停" }} counts={list.counts} onChange={(value) => list.update("status", value)} />
        <div className="list-toolbar repository-toolbar-filters">
          <ListSearch compact key={list.q} label="搜索项目" placeholder="仓库名称或项目 ID" value={list.q} onSearch={(value) => list.update("q", value)} />
          <ListSelect label="接入验证" value={readinessFilter} onValueChange={(value) => list.update("readiness", value)} options={[{ value: "all", label: "全部接入状态" }, { value: "ready", label: "已验证" }, { value: "needs_check", label: "待重新测试" }, { value: "paused", label: "已暂停" }, { value: "unknown", label: "待确认 / 未知" }]} />
          <ListSelect label="飞书通道" value={targetFilter} onValueChange={(value) => list.update("target", value)} options={[{ value: "all", label: "全部飞书通道" }, { value: "none", label: "未配置" }, ...(targets.data ?? []).map((item) => ({ value: String(item.id), label: item.name }))]} />
        </div>
      </div>
      {feedback && <p className="form-success repository-inline-feedback" role="status">{feedback}</p>}
      {(toggle.error || remove.error) && <p className="form-error repository-inline-feedback" role="alert">{(toggle.error || remove.error)?.message}</p>}
      <Table rowKey="id" tableLayout="fixed" columns={repositoryColumns} dataSource={list.filtered ?? []} loading={query.isFetching} locale={{ emptyText: query.error ? "无法读取项目配置" : query.data?.length ? <span>没有符合条件的仓库 <Button type="link" onClick={() => { const next = new URLSearchParams(listParams); for (const key of ["repo_q", "repo_status", "repo_target", "repo_readiness", "repo_page"]) next.delete(key); setListParams(next); }}>清空筛选</Button></span> : "尚未接入仓库" }} scroll={{ x: 865 }} pagination={list.pagination} />
    </Card></>}
  <Drawer open={info !== null} title={info ? `${info.name} · 接入信息` : "接入信息"} onClose={() => setInfo(null)} destroyOnHidden>
    {info && <><WebhookTokenCell key={`${info.id}-${tokenRevision}`} token={token} repositoryId={info.id} repositoryName={info.name} /><p>最近 Token 验证：{formatTime(info.last_webhook_at)}</p></>}
  </Drawer>
  {open && <Modal titleId="add-repo-title" className="repository-create-modal" onClose={closeAdd}><div className="modal-heading"><h2 id="add-repo-title">添加 GitLab 仓库</h2><button className="icon-button" type="button" aria-label="关闭" title="关闭" onClick={closeAdd}><X size={19} /></button></div>
    <div className="repository-editor-body">
      <RepositoryCreateForm token={token} form={form} draftVersion={draftVersion} targets={targets.data ?? []} pending={mutation.isPending} error={mutation.error} onField={field} onMetadata={(metadata) => setForm((current) => ({ ...current, ...metadata, remote_url: current.remote_url, target_branch: current.target_branch || metadata.target_branch, target_branches: current.target_branches?.length ? current.target_branches : [metadata.target_branch] }))} onSubmit={submit} onCancel={closeAdd} />
    </div>
  </Modal>}
  {editing && <Modal titleId="edit-repo-title" className="modal-wide repository-editor-modal" onClose={closeEditor}><div className="modal-heading"><div className="repository-modal-title-group"><h2 id="edit-repo-title">编辑 {editing.name}</h2><Tag color={editing.enabled ? "success" : "default"}>{editing.enabled ? "接收已启用" : "接收已暂停"}</Tag></div><button className="icon-button" type="button" aria-label="关闭" title="关闭" onClick={closeEditor} disabled={editPending}><X size={19} /></button></div>
    <div className="repository-editor-tabs" role="tablist" aria-label="仓库设置">
      <button className={`repository-editor-tab${editSection === "connection" ? " is-active" : ""}`} type="button" role="tab" aria-selected={editSection === "connection"} onClick={() => selectSection("connection")}>基础接入</button>
      <button className={`repository-editor-tab${editSection === "review" ? " is-active" : ""}`} type="button" role="tab" aria-selected={editSection === "review"} onClick={() => selectSection("review")}>评审参数</button>
      <button className={`repository-editor-tab${editSection === "agent" ? " is-active" : ""}`} type="button" role="tab" aria-selected={editSection === "agent"} onClick={() => selectSection("agent")}>自建 Agent</button>
      <button className={`repository-editor-tab${editSection === "publication" ? " is-active" : ""}`} type="button" role="tab" aria-selected={editSection === "publication"} onClick={() => selectSection("publication")}>结果发布</button>
      <button className={`repository-editor-tab${editSection === "diagnosis" ? " is-active" : ""}`} type="button" role="tab" aria-selected={editSection === "diagnosis"} onClick={() => selectSection("diagnosis")}>接入诊断</button>
    </div>
    <div className="repository-editor-body" ref={editorBody}>
    <form hidden={editSection !== "connection"} onSubmit={submitEdit} className="repository-main-form">
      <fieldset className="configuration-fields repository-basic-body" disabled={update.isPending}>
        <RepositoryConnectionFields
          grouped
          token={token}
          repositoryId={editing.id}
          remoteUrl={editForm.remote_url ?? editing.remote_url}
          gitlabToken={editForm.gitlab_token ?? ""}
          branches={editForm.target_branches ?? editing.target_branches ?? [editing.target_branch]}
          disabled={update.isPending}
          onRemote={(value) => setEditForm((current) => ({ ...current, remote_url: value, query_session_id: undefined }))}
          onToken={(value) => setEditForm((current) => ({ ...current, gitlab_token: value, query_session_id: undefined }))}
          onBranches={(value) => setEditForm((current) => ({ ...current, target_branches: value, target_branch: value[0] ?? "" }))}
          onResolved={(metadata) => setEditForm((current) => ({ ...current, ...metadata, remote_url: current.remote_url, target_branch: current.target_branch ?? editing.target_branch }))}
          scopeSide={<div className="repository-field-block"><div className="repository-field-head"><label htmlFor="edit-feishu-target">飞书配置</label></div><Select id="edit-feishu-target" aria-label="飞书配置" value={editForm.feishu_target_id ?? 0} disabled={update.isPending} onChange={(value) => setEditForm((current) => ({ ...current, feishu_target_id: value || null }))} options={[{ value: 0, label: "暂不关联" }, ...(targets.data ?? []).map((target) => ({ value: target.id, label: target.name }))]} /></div>}
          scopeFooter={<div className="repository-trigger-section">
            <div className="repository-field-head">
              <span className="repository-field-title">评审触发方式</span>
              <span className="repository-form-card-meta">合并前与目标分支合入同版本自动复用任务</span>
            </div>
            <div className="repository-trigger-options repository-trigger-inline" role="group" aria-label="评审触发方式">
              <Checkbox checked={editForm.premerge_enabled ?? false} disabled={update.isPending} onChange={(event) => setEditForm((current) => ({ ...current, premerge_enabled: event.target.checked }))}>合并前 MR 评审</Checkbox>
              <Checkbox checked={editForm.enable_default_branch_pushes ?? false} disabled={update.isPending} onChange={(event) => setEditForm((current) => ({ ...current, enable_default_branch_pushes: event.target.checked }))}>目标分支 Push 评审</Checkbox>
            </div>
          </div>}
        />
        <section className="repository-webhook-card" aria-label="GitLab Webhook 凭证">
          <div className="repository-webhook-card-head">
            <h3>GitLab Webhook 接入凭证</h3>
            <Button size="small" icon={<RotateCcw size={14} />} disabled={rotate.isPending || editing.auth_kind !== "secret"} onClick={() => rotateToken(editing)}>重新生成 Secret</Button>
          </div>
          <div className="repository-webhook-card-grid">
            <div className="repository-webhook-item">
              <span className="repository-webhook-label">回调地址</span>
              <div className="repository-webhook-inline">
                <code className="mono">{editing.webhook_url}</code>
                <Button icon={callbackCopied ? <Check size={14} /> : <Copy size={14} />} onClick={() => void copyCallback(editing.webhook_url)}>{callbackCopied ? "已复制" : "复制"}</Button>
              </div>
            </div>
            <div className="repository-webhook-item">
              <span className="repository-webhook-label">Webhook Secret</span>
              <WebhookTokenCell key={`${editing.id}-${tokenRevision}`} token={token} repositoryId={editing.id} repositoryName={editing.name} />
            </div>
          </div>
          {rotate.error && <p className="form-error" role="alert">{rotate.error.message}</p>}
          {rotate.isSuccess && <p className="form-success" role="status">Secret 已更新，请同步修改 GitLab Webhook</p>}
        </section>
        <div className="repository-checks-summary" role="region" aria-label="当前连接验证状态">
          <div className="repository-checks-summary-left">
            <span className="repository-checks-summary-label">连接验证状态</span>
            <Tag variant="filled" color={getReadiness(editing.id) === "ready" ? "green" : getReadiness(editing.id) === "needs_check" ? "orange" : "default"}>
              {getReadiness(editing.id) === "ready" ? "已验证" : getReadiness(editing.id) === "needs_check" ? "待重新测试" : getReadiness(editing.id) === "paused" ? "已暂停" : "待确认"}
            </Tag>
            {connectionDirty && <span className="repository-form-card-meta">请先保存基础接入更改后再前往测试</span>}
          </div>
          <Button type="link" size="small" onClick={() => selectSection("diagnosis")}>前往接入诊断测试连接 →</Button>
        </div>
        {update.error && <p className="form-error" role="alert">{update.error.message}</p>}
      </fieldset>
      <footer className="repository-sticky-footer">
        <div className={`repository-footer-status${connectionDirty ? " is-dirty" : update.isSuccess ? " is-saved" : ""}`} role="status">
          <span className="repository-status-dot" aria-hidden="true" />
          <span>{connectionDirty ? "有未保存的更改" : update.isSuccess ? "基础接入配置已保存" : "当前配置已保存"}</span>
        </div>
        <div className="form-actions">
          <Button onClick={closeEditor} disabled={editPending}>取消</Button>
          <Button type="primary" htmlType="submit" loading={update.isPending} disabled={!connectionDirty || update.isPending}>保存基础接入</Button>
        </div>
      </footer>
    </form>
    <div hidden={editSection !== "review"} className="repository-editor-panel repository-editor-stack"><ProjectReviewLimits token={token} repositoryId={editing.id} onStatusChange={setReviewStatus} /><PremergeSetting token={token} repositoryId={editing.id} targetBranch={(editing.target_branches ?? [editing.target_branch]).join("、")} contextOnly onOpenDiagnosis={() => selectSection("diagnosis")} onStatusChange={setPremergeStatus} /></div>
    <div hidden={editSection !== "agent"} className="repository-editor-panel">
      {(editSection === "agent" || agentStatus.dirty || agentStatus.pending) && <ProjectAgentSettings
        key={editing.id} token={token} repositoryId={editing.id} onStatusChange={setAgentStatus} />}
    </div>
    <div hidden={editSection !== "publication"} className="repository-editor-panel"><GitLabPublicationSetting token={token} repositoryId={editing.id} onStatusChange={setPublicationStatus} /></div>
    <div hidden={editSection !== "diagnosis"} className="repository-editor-panel"><RepositoryDiagnosis token={token} repository={editing} targets={targets.data ?? []} /></div>
    </div>
  </Modal>}
  </div>;
}
