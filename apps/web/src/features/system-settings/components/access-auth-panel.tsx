'use client';

import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { TableIconActions, TableIconButton } from '@/components/ui/icon-action';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useChangeAuthModeMutation,
  useCreateAuthUserMutation,
  useDeleteAuthUserMutation,
  useSaveLdapSettingsMutation,
  useTestLdapSettingsMutation,
  useUpdateAuthUserMutation,
} from '../api/mutations';
import {
  settingsAuthLdapQuery,
  settingsAuthModeQuery,
  settingsAuthUsersQuery,
} from '../api/queries';

const ROLE_OPTIONS = [
  { value: 'admin', label: '管理员' },
  { value: 'reviewer', label: '普通研发' },
  { value: 'reader', label: '只读' },
] as const;

const ROLE_LABELS: Record<string, string> = {
  admin: '管理员',
  reviewer: '普通研发',
  reader: '只读',
};

const LDAP_DEFAULT_ROLE_OPTIONS = [
  { value: 'reviewer', label: '普通研发' },
  { value: 'reader', label: '只读' },
] as const;

const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,64}$/;
const PAGE_SIZE = 25;

/** 访问权限与 OpenLDAP 配置面板：1:1 对齐 8781 顺序（1. 认证方式 → 2. OpenLDAP → 3. 账号管理 + 新增弹窗 + 搜索分页 + 创建时间）。 */
export function AccessAuthPanel({ canEdit }: { canEdit: boolean }) {
  const modeQuery = useQuery(settingsAuthModeQuery());
  const usersQuery = useQuery(settingsAuthUsersQuery());
  const ldapQuery = useQuery(settingsAuthLdapQuery());

  const changeMode = useChangeAuthModeMutation();
  const createUser = useCreateAuthUserMutation();
  const updateUser = useUpdateAuthUserMutation();
  const deleteUser = useDeleteAuthUserMutation();
  const saveLdap = useSaveLdapSettingsMutation();
  const testLdap = useTestLdapSettingsMutation();

  // 确认弹窗
  const [modeConfirmOpen, setModeConfirmOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{
    id: number;
    username: string;
  } | null>(null);

  // 搜索与分页
  const [userKeyword, setUserKeyword] = useState('');
  const [userPage, setUserPage] = useState(1);

  // 创建用户表单
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'admin' | 'reviewer' | 'reader'>('reviewer');

  // 编辑用户弹窗
  const [editUser, setEditUser] = useState<Record<string, unknown> | null>(
    null,
  );
  const [editRole, setEditRole] = useState<'admin' | 'reviewer' | 'reader'>(
    'reviewer',
  );
  const [editEnabled, setEditEnabled] = useState(true);
  const [editPassword, setEditPassword] = useState('');

  // OpenLDAP 表单
  const [isLdapOpen, setIsLdapOpen] = useState(false);
  const [ldapEnabled, setLdapEnabled] = useState(false);
  const [serverUrl, setServerUrl] = useState('');
  const [baseDn, setBaseDn] = useState('');
  const [bindDn, setBindDn] = useState('');
  const [bindPassword, setBindPassword] = useState('');
  const [userAttr, setUserAttr] = useState('uid');
  const [defaultRole, setDefaultRole] = useState<'reviewer' | 'reader'>(
    'reviewer',
  );
  const [tlsVerify, setTlsVerify] = useState(true);
  const [caCertPath, setCaCertPath] = useState('');
  const [timeoutSec, setTimeoutSec] = useState('5');

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const cfg = ldapQuery.data;
    if (!cfg) return;
    setLdapEnabled(Boolean(cfg.enabled));
    setServerUrl(String(cfg.server_url ?? ''));
    setBaseDn(String(cfg.base_dn ?? ''));
    setBindDn(String(cfg.bind_dn ?? ''));
    setUserAttr(String(cfg.user_attr ?? 'uid'));
    const rawRole = String(cfg.default_role ?? 'reviewer');
    setDefaultRole(rawRole === 'reader' ? 'reader' : 'reviewer');
    setTlsVerify(cfg.tls_verify !== false);
    setCaCertPath(String(cfg.ca_cert_path ?? ''));
    setTimeoutSec(String(cfg.timeout_seconds ?? 5));
    setBindPassword('');
  }, [ldapQuery.data]);

  const modeValue = String(modeQuery.data?.mode ?? 'dev');
  const usersEnabled =
    modeValue === 'users' || Boolean(modeQuery.data?.users_enabled);
  const users = usersQuery.data ?? [];
  const hasEnabledAdmin = users.some(
    (u) => u.role === 'admin' && Boolean(u.enabled ?? true),
  );
  const ldapAutoOpen = Boolean(
    ldapEnabled ||
      ldapQuery.data?.enabled ||
      saveLdap.isError ||
      testLdap.isError,
  );
  const showLdapForm = isLdapOpen || ldapAutoOpen;

  const filteredUsers = useMemo(() => {
    const kw = userKeyword.trim().toLowerCase();
    if (!kw) return users;
    return users.filter((u) =>
      [u.username, u.role, u.auth_source ?? u.source]
        .map((v) => String(v ?? ''))
        .join(' ')
        .toLowerCase()
        .includes(kw),
    );
  }, [users, userKeyword]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const safePage = Math.min(userPage, totalPages);
  const pageUsers = filteredUsers.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE,
  );

  async function confirmToggleMode() {
    const next = !usersEnabled;
    setNotice(null);
    setErrorMsg(null);
    try {
      await changeMode.mutateAsync(next);
      setNotice(next ? '已开启多用户账号模式' : '已关闭多用户账号模式');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '切换鉴权模式失败');
    } finally {
      setModeConfirmOpen(false);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    const trimmed = username.trim();
    if (!USERNAME_PATTERN.test(trimmed)) {
      setErrorMsg('用户名需为 3~64 位字母、数字、点、下划线或连字符');
      return;
    }
    if (password.length < 12) {
      setErrorMsg('密码长度至少 12 位');
      return;
    }
    try {
      await createUser.mutateAsync({
        username: trimmed,
        password,
        role,
      });
      setUsername('');
      setPassword('');
      setCreateModalOpen(false);
      setNotice(`已创建用户「${trimmed}」`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '创建用户失败');
    }
  }

  async function handleUpdateUser(e: React.FormEvent) {
    e.preventDefault();
    if (!editUser) return;
    if (editPassword && editPassword.length < 12) {
      setErrorMsg('重置密码长度至少 12 位');
      return;
    }
    setNotice(null);
    setErrorMsg(null);
    try {
      await updateUser.mutateAsync({
        userId: Number(editUser.id),
        body: {
          role: editRole,
          enabled: editEnabled,
          ...(editPassword ? { password: editPassword } : {}),
        },
      });
      setEditUser(null);
      setEditPassword('');
      setNotice('用户信息已更新');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '更新用户失败');
    }
  }

  async function confirmDeleteUser() {
    if (!deleteTarget) return;
    setNotice(null);
    setErrorMsg(null);
    try {
      await deleteUser.mutateAsync(deleteTarget.id);
      setNotice(`已删除用户「${deleteTarget.username}」`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除用户失败');
    } finally {
      setDeleteTarget(null);
    }
  }

  async function handleSaveLdap(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    const parsedTimeout = Math.min(30, Math.max(1, Number(timeoutSec) || 5));
    try {
      await saveLdap.mutateAsync({
        enabled: ldapEnabled,
        server_url: serverUrl.trim(),
        base_dn: baseDn.trim(),
        bind_dn: bindDn.trim(),
        ...(bindPassword ? { bind_password: bindPassword } : {}),
        user_attr: userAttr.trim() || 'uid',
        default_role: defaultRole,
        tls_verify: tlsVerify,
        ca_cert_path: caCertPath.trim() || undefined,
        timeout_seconds: parsedTimeout,
      });
      setBindPassword('');
      setNotice('OpenLDAP 配置已保存');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存 LDAP 配置失败');
    }
  }

  async function handleTestLdap() {
    setNotice(null);
    setErrorMsg(null);
    const parsedTimeout = Math.min(30, Math.max(1, Number(timeoutSec) || 5));
    try {
      const res = await testLdap.mutateAsync({
        server_url: serverUrl.trim() || null,
        base_dn: baseDn.trim() || null,
        bind_dn: bindDn.trim() || null,
        bind_password: bindPassword || null,
        user_attr: userAttr.trim() || 'uid',
        tls_verify: tlsVerify,
        ca_cert_path: caCertPath.trim() || undefined,
        timeout_seconds: parsedTimeout,
      });
      setNotice(String(res.message ?? 'OpenLDAP 连通测试成功'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'OpenLDAP 连通测试失败');
    }
  }

  return (
    <div className="space-y-4">
      {notice ? (
        <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
          {notice}
        </div>
      ) : null}
      {errorMsg ? (
        <div
          className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {errorMsg}
        </div>
      ) : null}

      {/* 认证方式 */}
      <Card className="rounded-xl border-card-border">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-base">认证方式</CardTitle>
            <Badge variant={usersEnabled ? 'default' : 'secondary'}>
              {usersEnabled ? '多人账号登录' : '本机 / 共享口令'}
            </Badge>
          </div>
          {canEdit ? (
            <label className="inline-flex items-center gap-2 text-xs text-foreground">
              <input
                checked={usersEnabled}
                disabled={
                  changeMode.isPending || (!usersEnabled && !hasEnabledAdmin)
                }
                onChange={() => setModeConfirmOpen(true)}
                type="checkbox"
              />
              <span>启用多人账号登录</span>
            </label>
          ) : null}
        </CardHeader>
      </Card>

      {/* 账号（弹窗新增 + 搜索分页 + 固定 5 列） */}
      <Card className="rounded-xl border-card-border">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-base">账号</CardTitle>
            <Badge variant="secondary">{users.length} 人</Badge>
            <span className="text-xs text-subtle">
              修改角色、状态或密码会使账号现有会话失效
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="搜索账号"
              className="h-9 w-48 rounded-[7px] text-[13px]"
              onChange={(e) => {
                setUserKeyword(e.target.value);
                setUserPage(1);
              }}
              placeholder="搜索用户名或角色…"
              value={userKeyword}
            />
            {canEdit ? (
              <Button
                className="h-9"
                onClick={() => {
                  setErrorMsg(null);
                  setRole(users.length === 0 ? 'admin' : 'reviewer');
                  setCreateModalOpen(true);
                }}
                size="sm"
              >
                <Plus className="size-3.5" />
                新增账号
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {usersQuery.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : users.length === 0 ? (
            <div className="space-y-3 py-8 text-center">
              <p className="text-sm text-muted">
                暂无账号，启用多人登录前需添加管理员。
              </p>
              {canEdit ? (
                <Button
                  onClick={() => {
                    setErrorMsg(null);
                    setRole('admin');
                    setCreateModalOpen(true);
                  }}
                  size="sm"
                >
                  添加管理员
                </Button>
              ) : null}
            </div>
          ) : pageUsers.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted">
              暂无符合条件的账号记录。
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table className="min-w-[600px] table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[28%]">用户名</TableHead>
                    <TableHead className="w-[20%]">角色</TableHead>
                    <TableHead className="w-[18%]">状态</TableHead>
                    <TableHead className="w-[24%]">创建时间</TableHead>
                    <TableHead className="w-[76px] text-left">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageUsers.map((u) => {
                    const id = Number(u.id);
                    const uname = String(u.username ?? '');
                    const urole = String(u.role ?? 'reader');
                    const authSource = String(
                      u.auth_source ?? u.source ?? 'local',
                    );
                    const enabledFlag = Boolean(u.enabled ?? true);
                    return (
                      <TableRow key={id}>
                        <TableCell className="truncate font-medium text-foreground">
                          <span className="inline-flex items-center gap-2">
                            <span>{uname}</span>
                            {authSource === 'ldap' ? (
                              <Badge variant="default">LDAP</Badge>
                            ) : null}
                          </span>
                        </TableCell>
                        <TableCell>
                          <span className="text-[13px] text-foreground">
                            {ROLE_LABELS[urole] ?? urole}
                          </span>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={enabledFlag ? 'success' : 'secondary'}
                          >
                            {enabledFlag ? '启用' : '停用'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted tabular-nums">
                          {u.created_at
                            ? (() => {
                                const d = new Date(String(u.created_at));
                                if (Number.isNaN(d.getTime())) {
                                  return String(u.created_at);
                                }
                                const mm = String(d.getMonth() + 1).padStart(
                                  2,
                                  '0',
                                );
                                const dd = String(d.getDate()).padStart(2, '0');
                                const hh = String(d.getHours()).padStart(
                                  2,
                                  '0',
                                );
                                const mi = String(d.getMinutes()).padStart(
                                  2,
                                  '0',
                                );
                                return `${mm}/${dd} ${hh}:${mi}`;
                              })()
                            : '—'}
                        </TableCell>
                        <TableCell className="text-left">
                          {canEdit ? (
                            <TableIconActions>
                              <TableIconButton
                                hint="编辑账号"
                                icon={<Pencil className="size-[15px]" />}
                                label={`编辑 ${uname}`}
                                onClick={() => {
                                  setEditUser(u);
                                  setEditRole(
                                    urole === 'admin' || urole === 'reader'
                                      ? urole
                                      : 'reviewer',
                                  );
                                  setEditEnabled(enabledFlag);
                                  setEditPassword('');
                                }}
                              />
                            </TableIconActions>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          {filteredUsers.length > PAGE_SIZE ? (
            <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
              <span>
                共{' '}
                <strong className="text-foreground">
                  {filteredUsers.length}
                </strong>{' '}
                个账号 · 第 {safePage} / {totalPages} 页
              </span>
              <div className="flex gap-2">
                <Button
                  disabled={safePage <= 1}
                  onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                  size="sm"
                  variant="outline"
                >
                  上一页
                </Button>
                <Button
                  disabled={safePage >= totalPages}
                  onClick={() =>
                    setUserPage((p) => Math.min(totalPages, p + 1))
                  }
                  size="sm"
                  variant="outline"
                >
                  下一页
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card className="rounded-xl border-card-border">
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <div className="flex items-center gap-2">
            <CardTitle className="text-base">企业 OpenLDAP 登录</CardTitle>
            <Badge
              variant={
                ldapEnabled || ldapQuery.data?.enabled ? 'default' : 'secondary'
              }
            >
              {ldapEnabled || ldapQuery.data?.enabled ? '已启用' : '未启用'}
            </Badge>
          </div>
          <Button
            aria-controls="ldap-settings"
            aria-expanded={showLdapForm}
            disabled={ldapAutoOpen}
            onClick={() => setIsLdapOpen((open) => !open)}
            size="sm"
            type="button"
            variant="link"
          >
            {showLdapForm ? '收起配置' : '展开配置'}
          </Button>
        </CardHeader>
        <CardContent hidden={!showLdapForm} id="ldap-settings">
          <form className="space-y-4 text-xs" onSubmit={handleSaveLdap}>
            <div className="space-y-1.5">
              <span className="block font-medium text-foreground">
                启用 OpenLDAP 登录
              </span>
              <Switch
                aria-label="启用 OpenLDAP 登录"
                checked={ldapEnabled}
                disabled={!canEdit}
                onCheckedChange={setLdapEnabled}
                size="sm"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <label
                  className="block font-medium text-foreground"
                  htmlFor="ldap-server-url"
                >
                  <span className="mr-0.5 text-danger">*</span>LDAP 地址
                  (ldaps://)
                </label>
                <Input
                  aria-label="LDAP Server URL"
                  className="h-9 text-xs"
                  disabled={!canEdit}
                  id="ldap-server-url"
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="ldaps://ldap.example.com:636"
                  value={serverUrl}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  className="block font-medium text-foreground"
                  htmlFor="ldap-base-dn"
                >
                  <span className="mr-0.5 text-danger">*</span>用户搜索根节点
                  (Base DN)
                </label>
                <Input
                  aria-label="Base DN"
                  className="h-9 text-xs"
                  disabled={!canEdit}
                  id="ldap-base-dn"
                  onChange={(e) => setBaseDn(e.target.value)}
                  placeholder="dc=example,dc=com"
                  value={baseDn}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  className="block font-medium text-foreground"
                  htmlFor="ldap-bind-dn"
                >
                  <span className="mr-0.5 text-danger">*</span>服务查询账号
                  (Bind DN)
                </label>
                <Input
                  aria-label="Bind DN"
                  className="h-9 text-xs"
                  disabled={!canEdit}
                  id="ldap-bind-dn"
                  onChange={(e) => setBindDn(e.target.value)}
                  placeholder="cn=readonly,dc=example,dc=com"
                  value={bindDn}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  className="block font-medium text-foreground"
                  htmlFor="ldap-bind-pw"
                >
                  <span className="mr-0.5 text-danger">*</span>服务账号密码
                </label>
                <Input
                  aria-label="Bind Password"
                  className="h-9 text-xs"
                  disabled={!canEdit}
                  id="ldap-bind-pw"
                  onChange={(e) => setBindPassword(e.target.value)}
                  placeholder="留空沿用已保存密码"
                  type="password"
                  value={bindPassword}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  className="block font-medium text-foreground"
                  htmlFor="ldap-user-attr"
                >
                  登录匹配属性
                </label>
                <Input
                  aria-label="用户属性名"
                  className="h-9 text-xs"
                  disabled={!canEdit}
                  id="ldap-user-attr"
                  onChange={(e) => setUserAttr(e.target.value)}
                  placeholder="uid 或 sAMAccountName"
                  value={userAttr}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  className="block font-medium text-foreground"
                  htmlFor="ldap-default-role"
                >
                  首次登录默认角色
                </label>
                <select
                  aria-label="LDAP 默认角色"
                  className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
                  disabled={!canEdit}
                  id="ldap-default-role"
                  onChange={(e) =>
                    setDefaultRole(
                      e.target.value === 'reader' ? 'reader' : 'reviewer',
                    )
                  }
                  value={defaultRole}
                >
                  {LDAP_DEFAULT_ROLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label
                  className="block font-medium text-foreground"
                  htmlFor="ldap-ca-cert"
                >
                  CA 证书路径 (可选)
                </label>
                <Input
                  aria-label="CA 证书路径"
                  className="h-9 text-xs"
                  disabled={!canEdit}
                  id="ldap-ca-cert"
                  onChange={(e) => setCaCertPath(e.target.value)}
                  placeholder="/etc/ssl/certs/ldap-ca.pem"
                  value={caCertPath}
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1.5">
                  <label
                    className="block font-medium text-foreground"
                    htmlFor="ldap-timeout"
                  >
                    连接超时 (秒)
                  </label>
                  <Input
                    aria-label="超时秒数"
                    className="h-9 text-xs"
                    disabled={!canEdit}
                    id="ldap-timeout"
                    max={30}
                    min={1}
                    onChange={(e) => setTimeoutSec(e.target.value)}
                    type="number"
                    value={timeoutSec}
                  />
                </div>
                <div className="space-y-1.5">
                  <span className="block font-medium text-foreground">
                    校验 TLS 证书
                  </span>
                  <div className="flex h-9 items-center">
                    <Switch
                      aria-label="校验 TLS 证书"
                      checked={tlsVerify}
                      disabled={!canEdit}
                      onCheckedChange={setTlsVerify}
                      size="sm"
                    />
                  </div>
                </div>
              </div>
            </div>
            {canEdit ? (
              <div className="flex flex-wrap gap-2">
                <Button disabled={saveLdap.isPending} size="sm" type="submit">
                  {saveLdap.isPending ? '保存中…' : '保存 LDAP 配置'}
                </Button>
                <Button
                  disabled={testLdap.isPending}
                  onClick={() => void handleTestLdap()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {testLdap.isPending ? '测试中…' : '测试 LDAP 连接'}
                </Button>
              </div>
            ) : null}
          </form>
        </CardContent>
      </Card>

      {/* 新增账号弹窗 */}
      <Dialog onOpenChange={setCreateModalOpen} open={createModalOpen}>
        <DialogContent className="min-h-[min(420px,calc(100dvh-20px))] max-h-[calc(100dvh-20px)] max-w-[650px] gap-0 rounded-lg p-0">
          <DialogHeader className="border-b border-border px-6 py-6 pr-14">
            <DialogTitle>添加账号</DialogTitle>
            <DialogDescription className="sr-only">
              用户名需为 3~64 位字母数字及 ._-，密码长度至少 12 位。
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4 px-6 pt-3 pb-6 text-sm"
            onSubmit={handleCreateUser}
          >
            <div className="space-y-1.5">
              <label className="font-medium" htmlFor="new-user-name">
                用户名
              </label>
              <Input
                autoComplete="username"
                className="h-10 rounded-md border-input bg-surface"
                id="new-user-name"
                onChange={(e) => setUsername(e.target.value)}
                placeholder="例如：zhangsan"
                required
                value={username}
              />
            </div>
            <div className="space-y-1.5">
              <label className="font-medium" htmlFor="new-user-role">
                角色
              </label>
              <select
                className="h-11 w-full rounded-md border border-input bg-surface px-2.5 text-sm"
                id="new-user-role"
                onChange={(e) =>
                  setRole(e.target.value as 'admin' | 'reviewer' | 'reader')
                }
                value={role}
              >
                {ROLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="font-medium" htmlFor="new-user-pwd">
                密码
              </label>
              <Input
                autoComplete="new-password"
                id="new-user-pwd"
                onChange={(e) => setPassword(e.target.value)}
                placeholder="至少 12 位强密码"
                required
                type="password"
                value={password}
              />
            </div>
            <DialogFooter>
              <Button
                onClick={() => setCreateModalOpen(false)}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={createUser.isPending} type="submit">
                保存账号
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 编辑用户弹窗 */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setEditUser(null);
        }}
        open={Boolean(editUser)}
      >
        <DialogContent className="max-w-[650px]">
          <DialogHeader>
            <DialogTitle>编辑 {String(editUser?.username ?? '')}</DialogTitle>
            <DialogDescription>
              调整角色、启停状态或重置本地密码（留空密码不修改）。
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3 text-xs" onSubmit={handleUpdateUser}>
            <select
              aria-label="修改角色"
              className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
              onChange={(e) =>
                setEditRole(e.target.value as 'admin' | 'reviewer' | 'reader')
              }
              value={editRole}
            >
              {ROLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5">
              <input
                checked={editEnabled}
                onChange={(e) => setEditEnabled(e.target.checked)}
                type="checkbox"
              />
              账号启用中
            </label>
            {String(editUser?.auth_source ?? editUser?.source ?? 'local') !==
            'ldap' ? (
              <Input
                aria-label="重置密码"
                autoComplete="new-password"
                onChange={(e) => setEditPassword(e.target.value)}
                placeholder="重置新密码（至少 12 位，留空不改）"
                type="password"
                value={editPassword}
              />
            ) : (
              <p className="text-muted">
                OpenLDAP 目录账号密码由外部目录服务托管，不支持在此重置。
              </p>
            )}
            <DialogFooter className="flex flex-wrap items-center justify-between gap-2 sm:justify-between">
              <div>
                {editUser ? (
                  <Button
                    disabled={deleteUser.isPending}
                    onClick={() => {
                      const target = {
                        id: Number(editUser.id),
                        username: String(editUser.username ?? ''),
                      };
                      setEditUser(null);
                      setDeleteTarget(target);
                    }}
                    size="sm"
                    type="button"
                    variant="destructive"
                  >
                    删除账号
                  </Button>
                ) : null}
              </div>
              <div className="flex gap-2">
                <Button
                  onClick={() => setEditUser(null)}
                  type="button"
                  variant="outline"
                >
                  取消
                </Button>
                <Button disabled={updateUser.isPending} type="submit">
                  保存修改
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 切换鉴权模式确认弹窗 */}
      <Dialog onOpenChange={setModeConfirmOpen} open={modeConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {usersEnabled ? '关闭多用户账号模式？' : '开启多用户账号模式？'}
            </DialogTitle>
            <DialogDescription>
              {usersEnabled
                ? '关闭后将回退至单口令/开发模式，确认继续？'
                : '开启后需使用本地账号或 OpenLDAP 登录，请确认已创建管理员账号。'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setModeConfirmOpen(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={changeMode.isPending}
              onClick={() => void confirmToggleMode()}
              type="button"
            >
              确认切换
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除用户确认弹窗 */}
      <Dialog
        onOpenChange={(v) => {
          if (!v) setDeleteTarget(null);
        }}
        open={deleteTarget !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除账号「{deleteTarget?.username}」？</DialogTitle>
            <DialogDescription>
              删除后该账号将无法继续登录平台，历史审计日志会保留。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setDeleteTarget(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={deleteUser.isPending}
              onClick={() => void confirmDeleteUser()}
              type="button"
              variant="destructive"
            >
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
