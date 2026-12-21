/** @description 管理员准备账号并显式启用多人认证；密码从不进入列表缓存。 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, Checkbox, Empty, Tag } from "antd";
import type { TableColumnsType } from "antd";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";

import { apiRequest } from "../api/client";
import { IconAction } from "../ui/IconAction";
import { ListSearch, ListTime } from "../ui/ListControls";
import { ListTable as Table } from "../ui/ListTable";
import { Modal } from "../ui/Modal";
import { PageHeader } from "../ui/PageHeader";
import { QueryState } from "../ui/QueryState";
import { ReadFeedback } from "../ui/ReadFeedback";
import { SelectField } from "../ui/SelectField";
import { Status } from "../ui/Status";
import { useLocalList } from "../ui/useLocalList";

import { LdapSettingsCard } from "./LdapSettingsCard";
import "../styles/configuration-lists.css";

type UserRole = "admin" | "reviewer" | "reader";
interface ManagementUser { id: number; username: string; role: UserRole; enabled: number; auth_source?: "local" | "ldap"; created_at: string }

const ROLE_LABELS: Record<UserRole, string> = {
  admin: "管理员",
  reviewer: "普通研发",
  reader: "只读",
};
const ROLE_OPTIONS = [
  { value: "admin", label: "管理员" },
  { value: "reviewer", label: "普通研发" },
  { value: "reader", label: "只读" },
];

function parseRole(value: string): UserRole {
  return value === "admin" || value === "reviewer" ? value : "reader";
}

/** 账号模式启用前至少需要一名管理员；切换后重新加载登录状态。 */
export function UsersPage({ token, embedded = false }: { /** 内存中的管理口令或会话。 */ token: string; /** 系统设置内省略页面留白并使用二级标题。 */ embedded?: boolean }) {
  const client = useQueryClient();
  const users = useQuery({ queryKey: ["management-users"], queryFn: () => apiRequest<ManagementUser[]>(token, "/api/auth/users") });
  const mode = useQuery({ queryKey: ["management-auth-mode"], queryFn: () => apiRequest<{ users_enabled: boolean }>(token, "/api/auth/mode") });
  const [adding, setAdding] = useState(false);
  const [editingUser, setEditingUser] = useState<ManagementUser | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("reviewer");
  const [editRole, setEditRole] = useState<UserRole>("reviewer");
  const [editEnabled, setEditEnabled] = useState(true);
  const [feedback, setFeedback] = useState("");
  const refresh = () => void client.invalidateQueries({ queryKey: ["management-users"] });
  const create = useMutation({
    mutationFn: () => apiRequest(token, "/api/auth/users", { method: "POST", body: JSON.stringify({ username, password, role }) }),
    onSuccess: () => { setAdding(false); setUsername(""); setPassword(""); setRole("reviewer"); setFeedback("账号已创建"); refresh(); },
  });
  const update = useMutation({
    mutationFn: ({ id, input }: { id: number; input: { role?: string; enabled?: boolean; password?: string } }) => apiRequest(token, `/api/auth/users/${id}`, { method: "POST", body: JSON.stringify(input) }),
    onSuccess: () => { setEditingUser(null); setPassword(""); setFeedback("账号已更新，原有会话已失效"); refresh(); void client.invalidateQueries({ queryKey: ["auth-me"] }); },
  });
  const remove = useMutation({
    mutationFn: (id: number) => apiRequest(token, `/api/auth/users/${id}`, { method: "DELETE" }),
    onSuccess: () => { setEditingUser(null); setFeedback("账号已删除"); refresh(); void client.invalidateQueries({ queryKey: ["auth-me"] }); },
  });
  const switchMode = useMutation({
    mutationFn: (users_enabled: boolean) => apiRequest(token, "/api/auth/mode", { method: "PUT", body: JSON.stringify({ users_enabled }) }),
    onSuccess: () => window.location.reload(),
  });
  function closeEditor() { setAdding(false); setEditingUser(null); setPassword(""); }
  function openEditor(user: ManagementUser) { update.reset(); remove.reset(); setEditingUser(user); setEditRole(user.role); setEditEnabled(Boolean(user.enabled)); setPassword(""); }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (adding) create.mutate();
    else if (editingUser) update.mutate({ id: editingUser.id, input: { role: editRole, enabled: editEnabled, ...(password ? { password } : {}) } });
  }
  const list = useLocalList(users.error ? undefined : users.data, (item) => item.username, (item) => item.enabled ? "enabled" : "disabled", "user_");
  const columns: TableColumnsType<ManagementUser> = [
    { title: "用户名", dataIndex: "username", key: "username", width: "28%", render: (value: string, user) => <><strong>{value}</strong>{user.auth_source === "ldap" && <Tag color="blue" style={{ marginLeft: 8 }}>LDAP</Tag>}</> },
    { title: "角色", dataIndex: "role", key: "role", width: "20%", render: (value: UserRole) => ROLE_LABELS[value] ?? value },
    { title: "状态", dataIndex: "enabled", key: "enabled", width: "18%", render: (value: number) => <Status value={value ? "enabled" : "disabled"} /> },
    { title: "创建时间", dataIndex: "created_at", key: "created_at", width: "24%", render: (value: string) => <ListTime value={value} /> },
    { title: "操作", key: "action", width: 76, render: (_: unknown, user) => <div className="table-icon-actions"><IconAction className="table-icon-btn" label={`编辑 ${user.username}`} hint="编辑账号" type="text" size="small" icon={<Pencil size={15} />} onClick={() => openEditor(user)} /></div> },
  ];
  const addButton = <Button type="primary" icon={<Plus size={17} />} onClick={() => { create.reset(); setPassword(""); setAdding(true); }}>添加账号</Button>;
  const noAccounts = users.isSuccess && !users.isFetching && users.data.length === 0;
  const showPagination = Boolean(list.filtered && list.filtered.length > list.pageSize);
  return <div className={`configuration-list-page ${embedded ? "settings-content" : "page"}`}>
    {!embedded && <PageHeader headingLevel={1} title="访问权限" actions={noAccounts ? undefined : addButton} />}
    {feedback && <p className="form-success" role="status">{feedback}</p>}
    <Card className="auth-mode-card" size="small"><div className="auth-mode-setting"><div className="auth-mode-title"><h2>认证方式</h2>{mode.isSuccess && <Tag color={mode.data.users_enabled ? "blue" : "default"}>{mode.data.users_enabled ? "多人账号登录" : "本机 / 共享口令"}</Tag>}</div>{mode.isSuccess ? <Checkbox checked={mode.data.users_enabled} disabled={mode.isFetching || switchMode.isPending || (!mode.data.users_enabled && (!users.isSuccess || !users.data.some((user) => user.role === "admin" && user.enabled)))} onChange={(event) => { if (window.confirm(event.target.checked ? "启用账号登录后，现有共享口令立即失效。确定继续？" : "关闭账号登录后恢复原有本机访问方式。确定继续？")) switchMode.mutate(event.target.checked); }}>启用多人账号登录</Checkbox> : <span>认证方式待确认</span>}</div><ReadFeedback name="认证方式" loading={mode.isPending} error={mode.error} onRetry={() => void mode.refetch()} /><QueryState loading={false} error={switchMode.error} /></Card>
    <Card className="users-table-card" size="small" title={<div className="users-table-title-row"><h2 className="users-table-heading">账号</h2><span className="users-table-count">{users.isSuccess ? `${users.data.length} 人` : "人数待确认"}</span></div>} extra={<span className="users-table-hint">修改角色、状态或密码会使账号现有会话失效</span>}><QueryState loading={users.isLoading} error={users.error} onRetry={() => void users.refetch()} />{noAccounts ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无账号，启用多人登录前需添加管理员。"><Button type="primary" icon={<Plus size={17} />} onClick={() => { create.reset(); setPassword(""); setRole("admin"); setAdding(true); }}>添加管理员</Button></Empty> : <><div className="configuration-toolbar users-table-toolbar"><ListSearch key={list.q} label="搜索账号" placeholder="搜索用户名" value={list.q} onSearch={(value) => list.update("q", value)} />{embedded && addButton}</div><Table rowKey="id" tableLayout="fixed" columns={columns} dataSource={list.filtered ?? []} loading={users.isFetching} locale={{ emptyText: users.error ? "无法读取账号" : "暂无账号，先添加一名管理员" }} scroll={{ x: 600 }} pagination={showPagination ? list.pagination : false} /></>}</Card>
    <LdapSettingsCard token={token} />
    {(adding || editingUser) && <Modal titleId="user-title" onClose={closeEditor}><div className="modal-heading"><h2 id="user-title">{adding ? "添加账号" : `编辑 ${editingUser?.username}`}</h2><button className="icon-button" type="button" title="关闭" aria-label="关闭" onClick={closeEditor}><X size={19} /></button></div><form className="settings-form hook-form" onSubmit={submit}>
      {adding ? <><label>用户名<input value={username} onChange={(event) => setUsername(event.target.value)} minLength={3} maxLength={64} pattern="[A-Za-z0-9._-]+" required /></label><SelectField label="角色" value={role} onValueChange={(value) => setRole(parseRole(value))} options={ROLE_OPTIONS} /></> : <><SelectField label="角色" value={editRole} onValueChange={(value) => setEditRole(parseRole(value))} options={ROLE_OPTIONS} /><label className="checkbox-label"><input type="checkbox" checked={editEnabled} onChange={(event) => setEditEnabled(event.target.checked)} />启用账号</label></>}
      {(adding || editingUser?.auth_source !== "ldap") && <label>{adding ? "密码" : "新密码（留空则不修改）"}<input type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={12} maxLength={128} required={adding} /></label>}
      {(create.error || update.error || remove.error) && <p className="form-error" role="alert">{(create.error || update.error || remove.error)?.message}</p>}
      <div className="form-actions account-form-actions">{editingUser && <button className="button button-danger account-delete" type="button" disabled={remove.isPending} onClick={() => { if (window.confirm(`确定删除账号“${editingUser.username}”？该账号会立即退出登录。`)) remove.mutate(editingUser.id); }}><Trash2 size={16} />删除账号</button>}<button className="button button-secondary" type="button" onClick={closeEditor}>取消</button><button className="button button-primary" type="submit" disabled={create.isPending || update.isPending}>保存账号</button></div>
    </form></Modal>}
  </div>;
}
