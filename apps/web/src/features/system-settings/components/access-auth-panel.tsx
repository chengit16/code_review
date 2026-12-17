'use client';

import { useQuery } from '@tanstack/react-query';
import { FlaskConical, Pencil, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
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
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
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
  { value: 'admin', label: '管理员 (admin)' },
  { value: 'reviewer', label: '评审人 (reviewer)' },
  { value: 'reader', label: '只读成员 (reader)' },
] as const;

const LDAP_DEFAULT_ROLE_OPTIONS = [
  { value: 'reviewer', label: '评审人 (reviewer)' },
  { value: 'reader', label: '只读成员 (reader)' },
] as const;

const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,64}$/;

/** 访问权限与 OpenLDAP 配置面板：严格使用 admin / reviewer / reader 角色与 12 位密码规则。 */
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

  async function handleToggleMode() {
    const next = !usersEnabled;
    if (
      !window.confirm(
        next
          ? '开启多用户账号模式后需使用账号密码或 LDAP 登录，请确认已存在管理员账号。确认切换？'
          : '关闭多用户账号模式将回退至单口令/开发模式，确认继续？',
      )
    ) {
      return;
    }
    setNotice(null);
    setErrorMsg(null);
    try {
      await changeMode.mutateAsync(next);
      setNotice(next ? '已开启多用户账号模式' : '已关闭多用户账号模式');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '切换鉴权模式失败');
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

      {/* 鉴权模式切换 */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <div>
            <CardTitle className="text-base">访问鉴权模式</CardTitle>
            <p className="mt-0.5 text-xs text-muted">
              当前鉴权模式: {modeValue}
            </p>
          </div>
          {canEdit ? (
            <Button
              disabled={changeMode.isPending}
              onClick={() => void handleToggleMode()}
              size="sm"
              variant={usersEnabled ? 'outline' : 'default'}
            >
              {usersEnabled ? '关闭多用户模式' : '开启多用户账号模式'}
            </Button>
          ) : null}
        </CardHeader>
      </Card>

      {/* 用户列表与新增 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            本地与目录账号（{users.length}）
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {canEdit ? (
            <form
              className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-secondary/15 p-3 text-xs sm:grid-cols-4"
              onSubmit={handleCreateUser}
            >
              <Input
                aria-label="新用户名"
                onChange={(e) => setUsername(e.target.value)}
                placeholder="用户名（3~64 位）"
                value={username}
              />
              <Input
                aria-label="初始密码"
                onChange={(e) => setPassword(e.target.value)}
                placeholder="初始密码（至少 12 位）"
                type="password"
                value={password}
              />
              <select
                aria-label="用户角色"
                className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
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
              <Button disabled={createUser.isPending} size="sm" type="submit">
                <Plus className="mr-1 size-3.5" />
                新增账号
              </Button>
            </form>
          ) : null}

          {usersQuery.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>用户名</TableHead>
                    <TableHead>角色</TableHead>
                    <TableHead>来源</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.map((u) => {
                    const id = Number(u.id);
                    const uname = String(u.username ?? '');
                    const urole = String(u.role ?? 'reader');
                    const authSource = String(
                      u.auth_source ?? u.source ?? 'local',
                    );
                    const enabledFlag = Boolean(u.enabled);
                    return (
                      <TableRow key={id}>
                        <TableCell className="font-medium text-foreground">
                          {uname}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{urole}</Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted">
                          {authSource === 'ldap' ? 'OpenLDAP' : '本地账号'}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={enabledFlag ? 'success' : 'secondary'}
                          >
                            {enabledFlag ? '启用' : '停用'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {canEdit ? (
                            <div className="flex justify-end gap-1.5">
                              <Button
                                aria-label={`编辑用户 ${uname}`}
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
                                size="sm"
                                variant="ghost"
                              >
                                <Pencil className="size-3.5" />
                              </Button>
                              <Button
                                aria-label={`删除用户 ${uname}`}
                                disabled={deleteUser.isPending}
                                onClick={() => {
                                  if (
                                    window.confirm(`确认删除用户「${uname}」？`)
                                  ) {
                                    deleteUser.mutate(id);
                                  }
                                }}
                                size="sm"
                                variant="ghost"
                              >
                                <Trash2 className="size-3.5 text-danger" />
                              </Button>
                            </div>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* OpenLDAP 配置表单 */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">OpenLDAP 目录认证</CardTitle>
          <Button
            disabled={testLdap.isPending}
            onClick={() => void handleTestLdap()}
            size="sm"
            type="button"
            variant="outline"
          >
            <FlaskConical className="mr-1 size-3.5" />
            {testLdap.isPending ? '测试中…' : '测试草稿连通'}
          </Button>
        </CardHeader>
        <CardContent>
          <form className="space-y-3 text-xs" onSubmit={handleSaveLdap}>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-1.5">
                <input
                  checked={ldapEnabled}
                  disabled={!canEdit}
                  onChange={(e) => setLdapEnabled(e.target.checked)}
                  type="checkbox"
                />
                启用 OpenLDAP 登录
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  checked={tlsVerify}
                  disabled={!canEdit}
                  onChange={(e) => setTlsVerify(e.target.checked)}
                  type="checkbox"
                />
                校验 TLS 证书
              </label>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                aria-label="LDAP Server URL"
                disabled={!canEdit}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="ldaps://ldap.example.com:636"
                value={serverUrl}
              />
              <Input
                aria-label="Base DN"
                disabled={!canEdit}
                onChange={(e) => setBaseDn(e.target.value)}
                placeholder="dc=example,dc=com"
                value={baseDn}
              />
              <Input
                aria-label="Bind DN"
                disabled={!canEdit}
                onChange={(e) => setBindDn(e.target.value)}
                placeholder="cn=readonly,dc=example,dc=com"
                value={bindDn}
              />
              <Input
                aria-label="Bind Password"
                disabled={!canEdit}
                onChange={(e) => setBindPassword(e.target.value)}
                placeholder="Bind 密码（留空沿用原值）"
                type="password"
                value={bindPassword}
              />
              <Input
                aria-label="用户属性名"
                disabled={!canEdit}
                onChange={(e) => setUserAttr(e.target.value)}
                placeholder="uid 或 sAMAccountName"
                value={userAttr}
              />
              <div className="flex gap-2">
                <select
                  aria-label="LDAP 默认角色"
                  className="h-9 flex-1 rounded-lg border border-input bg-surface px-2.5 text-xs"
                  disabled={!canEdit}
                  onChange={(e) =>
                    setDefaultRole(
                      e.target.value === 'reader' ? 'reader' : 'reviewer',
                    )
                  }
                  value={defaultRole}
                >
                  {LDAP_DEFAULT_ROLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      默认：{opt.label}
                    </option>
                  ))}
                </select>
                <Input
                  aria-label="超时秒数"
                  className="w-24"
                  disabled={!canEdit}
                  max={30}
                  min={1}
                  onChange={(e) => setTimeoutSec(e.target.value)}
                  type="number"
                  value={timeoutSec}
                />
              </div>
              <Input
                aria-label="CA 证书路径"
                className="sm:col-span-2"
                disabled={!canEdit}
                onChange={(e) => setCaCertPath(e.target.value)}
                placeholder="可选 CA 证书路径（如 /etc/ssl/certs/ldap-ca.pem）"
                value={caCertPath}
              />
            </div>
            {canEdit ? (
              <Button disabled={saveLdap.isPending} size="sm" type="submit">
                <Save className="mr-1.5 size-3.5" />
                {saveLdap.isPending ? '保存中…' : '保存 OpenLDAP 配置'}
              </Button>
            ) : null}
          </form>
        </CardContent>
      </Card>

      {/* 编辑用户弹窗 */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setEditUser(null);
        }}
        open={Boolean(editUser)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              编辑账号「{String(editUser?.username ?? '')}」
            </DialogTitle>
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
            <DialogFooter>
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
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
