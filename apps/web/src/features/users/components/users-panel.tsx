'use client';

import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { parseProblemDetails } from '@/lib/api';
import {
  useCreateUserMutation,
  useDeleteUserMutation,
  useTestLdapMutation,
} from '../api/mutations';
import {
  authModeQuery,
  ldapSettingsQuery,
  usersListQuery,
} from '../api/queries';
import { createUserFormSchema } from '../schema';

/** 用户权限与 LDAP 配置管理面板。 */
export function UsersPanel() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'admin' | 'reviewer' | 'reader'>('reviewer');
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const modeQuery = useQuery(authModeQuery());
  const usersQuery = useQuery(usersListQuery());
  const ldapQuery = useQuery(ldapSettingsQuery());

  const createMutation = useCreateUserMutation();
  const deleteMutation = useDeleteUserMutation();
  const testLdapMutation = useTestLdapMutation();

  const onCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNotice(null);
    setActionError(null);
    const parsed = createUserFormSchema.safeParse({ username, password, role });
    if (!parsed.success) {
      setActionError(parsed.error.issues[0]?.message ?? '表单校验失败');
      return;
    }
    try {
      await createMutation.mutateAsync(parsed.data);
      setNotice(`账号 ${parsed.data.username} 已创建`);
      setUsername('');
      setPassword('');
    } catch (err) {
      setActionError(parseProblemDetails(err).message);
    }
  };

  const currentMode =
    typeof modeQuery.data?.mode === 'string'
      ? modeQuery.data.mode
      : typeof modeQuery.data?.auth_mode === 'string'
        ? modeQuery.data.auth_mode
        : 'local';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">当前鉴权模式: {currentMode}</Badge>
      </div>

      {notice ? (
        <p className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p
          className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {actionError}
        </p>
      ) : null}

      <Tabs defaultValue="accounts">
        <TabsList>
          <TabsTrigger value="accounts">账号列表</TabsTrigger>
          <TabsTrigger value="ldap">LDAP 配置</TabsTrigger>
        </TabsList>

        <TabsContent className="space-y-4" value="accounts">
          <Card>
            <CardHeader>
              <CardTitle>新建账号</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                className="grid gap-3 sm:grid-cols-4 sm:items-end"
                onSubmit={onCreate}
              >
                <div className="space-y-1">
                  <label
                    className="text-xs font-medium text-muted"
                    htmlFor="user-username"
                  >
                    用户名
                  </label>
                  <Input
                    id="user-username"
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="alice"
                    value={username}
                  />
                </div>
                <div className="space-y-1">
                  <label
                    className="text-xs font-medium text-muted"
                    htmlFor="user-password"
                  >
                    初始密码
                  </label>
                  <Input
                    id="user-password"
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="至少 12 位"
                    type="password"
                    value={password}
                  />
                </div>
                <div className="space-y-1">
                  <label
                    className="text-xs font-medium text-muted"
                    htmlFor="user-role"
                  >
                    角色
                  </label>
                  <select
                    className="flex h-9 w-full rounded-md border border-border bg-bg px-3 text-sm"
                    id="user-role"
                    onChange={(e) =>
                      setRole(e.target.value as 'admin' | 'reviewer' | 'reader')
                    }
                    value={role}
                  >
                    <option value="reviewer">reviewer</option>
                    <option value="reader">reader</option>
                    <option value="admin">admin</option>
                  </select>
                </div>
                <Button disabled={createMutation.isPending} type="submit">
                  创建账号
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>系统账号（{usersQuery.data?.length ?? 0}）</CardTitle>
            </CardHeader>
            <CardContent>
              {usersQuery.isPending ? (
                <Skeleton className="h-24 w-full" />
              ) : usersQuery.isError ? (
                <p className="text-sm text-danger" role="alert">
                  {parseProblemDetails(usersQuery.error).message}
                </p>
              ) : (usersQuery.data ?? []).length === 0 ? (
                <p className="py-4 text-sm text-muted">暂无账号记录。</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>ID</TableHead>
                      <TableHead>用户名</TableHead>
                      <TableHead>角色</TableHead>
                      <TableHead>来源</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(usersQuery.data ?? []).map((user) => (
                      <TableRow key={user.id}>
                        <TableCell className="font-mono text-xs">
                          #{user.id}
                        </TableCell>
                        <TableCell className="font-medium">
                          {user.username}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{user.role}</Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted">
                          {user.source ?? 'local'}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            disabled={deleteMutation.isPending}
                            onClick={async () => {
                              setNotice(null);
                              setActionError(null);
                              try {
                                await deleteMutation.mutateAsync(user.id);
                                setNotice(`已删除账号 ${user.username}`);
                              } catch (err) {
                                setActionError(
                                  parseProblemDetails(err).message,
                                );
                              }
                            }}
                            size="sm"
                            variant="ghost"
                          >
                            删除
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="ldap">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>LDAP 集成配置（脱敏视图）</CardTitle>
              <Button
                disabled={testLdapMutation.isPending}
                onClick={async () => {
                  setNotice(null);
                  setActionError(null);
                  try {
                    await testLdapMutation.mutateAsync();
                    setNotice('LDAP 连通性测试通过');
                  } catch (err) {
                    setActionError(parseProblemDetails(err).message);
                  }
                }}
                size="sm"
                variant="outline"
              >
                测试连通性
              </Button>
            </CardHeader>
            <CardContent>
              {ldapQuery.isPending ? (
                <Skeleton className="h-24 w-full" />
              ) : ldapQuery.isError ? (
                <p className="text-sm text-danger" role="alert">
                  {parseProblemDetails(ldapQuery.error).message}
                </p>
              ) : ldapQuery.data ? (
                <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                  {(
                    [
                      [
                        '启用状态',
                        ldapQuery.data.enabled ? '已启用' : '未启用',
                      ],
                      ['服务器地址', String(ldapQuery.data.server_url ?? '—')],
                      ['Base DN', String(ldapQuery.data.base_dn ?? '—')],
                      ['Bind DN', String(ldapQuery.data.bind_dn ?? '—')],
                      ['用户属性', String(ldapQuery.data.user_attr ?? 'uid')],
                      [
                        '默认角色',
                        String(ldapQuery.data.default_role ?? 'reviewer'),
                      ],
                      [
                        'TLS 证书校验',
                        ldapQuery.data.tls_verify !== false ? '开启' : '关闭',
                      ],
                      [
                        '连接超时',
                        `${String(ldapQuery.data.timeout_seconds ?? 5)} 秒`,
                      ],
                    ] as const
                  ).map(([label, val]) => (
                    <div
                      className="flex items-center justify-between gap-2 rounded-md border border-border bg-secondary/15 px-3 py-2"
                      key={label}
                    >
                      <span className="text-muted">{label}</span>
                      <span className="font-mono text-foreground">{val}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
