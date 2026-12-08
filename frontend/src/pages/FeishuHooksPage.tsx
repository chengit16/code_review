/** @description 飞书机器人作为独立通知通道，可被多个 GitLab 仓库共享。 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, Checkbox, Divider, Input, Tag } from "antd";
import { Plus, Save, X } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";

import { apiRequest } from "../api/client";
import type { NotificationTarget, NotificationTargetInput, Repository } from "../api/types";
import { ConnectionChecks, ConnectionCheckStatus } from "../ui/ConnectionChecks";
import { ConfigurationCards } from "../ui/ConfigurationCards";
import { ListSearch, ListStatusNav } from "../ui/ListControls";
import { Modal } from "../ui/Modal";
import { PageHeader } from "../ui/PageHeader";
import { QueryState } from "../ui/QueryState";
import { ReadFeedback } from "../ui/ReadFeedback";
import { confirmDiscard, UnsavedChangesGuard } from "../ui/UnsavedChangesGuard";
import { useLocalList } from "../ui/useLocalList";

import "../styles/configuration-lists.css";

interface TargetForm {
  name: string;
  webhookUrl: string;
  signingSecret: string;
  clearSigning: boolean;
}

const emptyForm: TargetForm = { name: "", webhookUrl: "", signingSecret: "", clearSigning: false };

/** 维护通知通道及连接测试；服务端负责配置写入权限校验。 */
export function FeishuHooksPage({ token, embedded = false }: {
  /** 内存中的管理口令。 */ token: string;
  /** 嵌入系统设置时使用二级标题和内容布局。 */ embedded?: boolean;
}) {
  const queryClient = useQueryClient();
  const targets = useQuery({ queryKey: ["notification-targets"], queryFn: () => apiRequest<NotificationTarget[]>(token, "/api/notification-targets") });
  const repositories = useQuery({ queryKey: ["repositories"], queryFn: () => apiRequest<Repository[]>(token, "/api/repositories") });
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<NotificationTarget | null>(null);
  const [form, setForm] = useState<TargetForm>(emptyForm);
  const dirty = open && JSON.stringify(form) !== JSON.stringify({ ...emptyForm, name: editing?.name ?? "" });
  const closeEditor = () => { if (!save.isPending && confirmDiscard(dirty)) { setOpen(false); setForm(emptyForm); } };
  const [feedback, setFeedback] = useState("");

  const save = useMutation({
    mutationFn: ({ targetId, input }: { targetId: number | null; input: NotificationTargetInput }) =>
      apiRequest<NotificationTarget>(token, targetId === null ? "/api/notification-targets" : `/api/notification-targets/${targetId}`, {
        method: "POST", body: JSON.stringify(input),
      }),
    onSuccess: () => {
      setOpen(false);
      setEditing(null);
      setForm(emptyForm);
      setFeedback("通知通道已保存，可在列表独立测试，再关联项目。");
      void queryClient.invalidateQueries({ queryKey: ["notification-targets"] });
      void queryClient.invalidateQueries({ queryKey: ["repositories"] });
    },
  });
  const remove = useMutation({
    mutationFn: (targetId: number) => apiRequest<{ status: string }>(token, `/api/notification-targets/${targetId}`, { method: "DELETE" }),
    onSuccess: () => {
      setFeedback("飞书配置已删除，关联仓库已解除绑定");
      void queryClient.invalidateQueries({ queryKey: ["notification-targets"] });
      void queryClient.invalidateQueries({ queryKey: ["repositories"] });
    },
  });

  function beginAdd() {
    setEditing(null);
    setForm(emptyForm);
    setOpen(true);
    save.reset();
  }

  function beginEdit(target: NotificationTarget) {
    setEditing(target);
    setForm({ ...emptyForm, name: target.name });
    setOpen(true);
    save.reset();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const input: NotificationTargetInput = { name: form.name.trim() };
    if (form.webhookUrl.trim()) input.webhook_url = form.webhookUrl.trim();
    if (form.signingSecret) input.signing_secret = form.signingSecret;
    if (form.clearSigning) input.signing_secret = "";
    save.mutate({ targetId: editing?.id ?? null, input });
  }

  function deleteTarget(target: NotificationTarget) {
    if (!window.confirm(`确定删除飞书配置“${target.name}”？${target.repository_count} 个关联仓库将不再发送通知。`)) return;
    setFeedback("");
    remove.reset();
    remove.mutate(target.id);
  }

  const list = useLocalList(
    targets.error ? undefined : targets.data,
    (item) => {
      const linkedNames = repositories.data?.filter((repo) => repo.feishu_target_id === item.id).map((repo) => repo.name).join(" ") ?? "";
      return `${item.name} ${linkedNames}`;
    },
    (item) => item.has_signing_secret ? "signed" : "unsigned",
    "feishu_",
  );
  const addButton = <Button type="primary" icon={<Plus size={17} />} onClick={beginAdd}>新增飞书配置</Button>;

  return <div className={embedded ? "settings-content" : "page"}>
    {!embedded && <PageHeader headingLevel={1} title="飞书配置" actions={addButton} />}
    <UnsavedChangesGuard dirty={dirty} />
    {feedback && <p className="form-success" role="status">{feedback}</p>}
    {remove.error && <p className="form-error" role="alert">{remove.error.message}</p>}
    <QueryState loading={targets.isLoading} error={targets.error} onRetry={() => void targets.refetch()} />
    <ReadFeedback name="关联仓库" loading={repositories.isPending} error={repositories.error} onRetry={() => void repositories.refetch()} />
    <section className="configuration-catalog" aria-label="飞书通道配置">
      <div className="configuration-toolbar">
        <ListStatusNav value={list.status} labels={{ all: "全部", signed: "已配签名", unsigned: "未配签名" }} counts={list.counts} onChange={(value) => list.update("status", value)} />
        <div className="configuration-toolbar-right">
          <ListSearch key={list.q} label="搜索通道" placeholder="搜索通道名或关联项目" value={list.q} onSearch={(value) => list.update("q", value)} />
          {embedded && addButton}
        </div>
      </div>
      <ConfigurationCards label="飞书通道列表" list={list} loading={targets.isFetching} failed={Boolean(targets.error)} emptyText={list.q ? "没有匹配的飞书通道" : "暂无飞书配置"} renderItem={(target) => {
        const linked = repositories.data?.filter((item) => item.feishu_target_id === target.id) ?? [];
        return <Card key={target.id} className={`configuration-item-card${target.has_signing_secret ? " configuration-item-card-signed" : ""}`} size="small"><article aria-label={`飞书通道 ${target.name}`}>
          <header className="configuration-card-heading">
            <div><h3>{target.name}</h3></div>
            <div className="configuration-card-tags">
              <Tag color={target.has_signing_secret ? "success" : "default"}>{target.has_signing_secret ? "已配签名" : "未配签名"}</Tag>
              <Tag color="blue">{target.repository_count} 个项目</Tag>
            </div>
          </header>
          <div className="configuration-card-feishu-facts">
            <div className="configuration-card-feishu-col">
              <span className="configuration-card-fact-label">关联项目</span>
              <div className="configuration-card-project-chips">
                {!repositories.isSuccess ? <span className="configuration-card-muted">关联项目待确认</span>
                  : linked.length ? linked.slice(0, 3).map((item) => <Tag key={item.id} className="mono">{item.name}</Tag>)
                    : <span className="configuration-card-muted">尚未关联项目</span>}
                {linked.length > 3 && <details className="configuration-card-details"><summary>其余 {linked.length - 3} 个项目</summary>{linked.slice(3).map((item) => <p key={item.id}>{item.name}</p>)}</details>}
              </div>
            </div>
            <div className="configuration-card-feishu-col is-right">
              <span className="configuration-card-fact-label">最近连接测试</span>
              <ConnectionCheckStatus token={token} kind="feishu" notificationTargetId={target.id} />
            </div>
          </div>
          <footer className="configuration-card-footer configuration-card-footer-models">
            <div className="configuration-card-footer-left">
              <ConnectionChecks compact hideStatus buttonLabel="测试通知" token={token} kinds={["feishu"]} notificationTargetId={target.id} />
              <Tag color="orange" className="connection-check-risk-tag">发真实消息</Tag>
            </div>
            <div className="configuration-card-actions">
              <Button type="link" aria-label={`编辑 ${target.name}`} onClick={() => beginEdit(target)}>编辑</Button>
              <Divider type="vertical" />
              <Button type="text" danger aria-label={`删除 ${target.name}`} disabled={remove.isPending} onClick={() => deleteTarget(target)}>删除</Button>
            </div>
          </footer>
        </article></Card>;
      }} />
    </section>
    {open && <Modal titleId="target-title" onClose={closeEditor}>
      <div className="modal-heading"><h2 id="target-title">{editing ? `编辑 ${editing.name}` : "新增飞书配置"}</h2><button className="icon-button" type="button" title="关闭" aria-label="关闭" onClick={closeEditor}><X size={19} /></button></div>
      <form className="settings-form hook-form" onSubmit={submit}><fieldset className="form-fields" disabled={save.isPending}>
        <label>配置名称<Input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} required /></label>
        <label>Webhook URL<Input.Password autoComplete="new-password" value={form.webhookUrl} onChange={(event) => setForm((current) => ({ ...current, webhookUrl: event.target.value }))} placeholder={editing ? "留空则保留当前地址" : "https://open.feishu.cn/open-apis/bot/v2/hook/…"} required={!editing} /></label>
        <label>签名密钥<Input.Password autoComplete="new-password" value={form.signingSecret} onChange={(event) => setForm((current) => ({ ...current, signingSecret: event.target.value, clearSigning: false }))} placeholder={editing?.has_signing_secret ? "留空则保留当前密钥" : "未启用签名校验时留空"} disabled={form.clearSigning} /></label>
        {editing?.has_signing_secret && <Checkbox checked={form.clearSigning} onChange={(event) => setForm((current) => ({ ...current, clearSigning: event.target.checked, signingSecret: "" }))}>移除签名密钥</Checkbox>}
        {save.error && <p className="form-error" role="alert">{save.error.message}</p>}
        <div className="form-actions"><Button onClick={closeEditor}>取消</Button><Button type="primary" htmlType="submit" icon={<Save size={15} />} loading={save.isPending}>保存通知通道</Button></div>
      </fieldset></form>
      {editing && <div className="hook-form"><ConnectionChecks token={token} kinds={["feishu"]} notificationTargetId={editing.id} enabled={!dirty} /></div>}
    </Modal>}
  </div>;
}
