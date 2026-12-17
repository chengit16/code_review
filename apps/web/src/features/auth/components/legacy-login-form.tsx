'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { z } from 'zod';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { parseProblemDetails } from '@/lib/api';
import {
  useLegacyLoginMutation,
  useLegacyLogoutMutation,
} from '../api/mutations';
import { currentSessionQuery } from '../api/queries';

const loginFormSchema = z.object({
  username: z.string().trim().min(1, '请输入用户名'),
  password: z.string().min(1, '请输入密码'),
});

/** 存量账号 / LDAP 统一登录表单：登录后通过 Session Cookie 同时打通存量与 v2 接口。 */
export function LegacyLoginForm() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const sessionQuery = useQuery(currentSessionQuery());
  const loginMutation = useLegacyLoginMutation();
  const logoutMutation = useLegacyLogoutMutation();

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    const parsed = loginFormSchema.safeParse({ username, password });
    if (!parsed.success) {
      setErrorMessage(parsed.error.issues[0]?.message ?? '请填写账号与密码');
      return;
    }
    try {
      await loginMutation.mutateAsync(parsed.data);
      router.push('/overview');
      router.refresh();
    } catch (error) {
      setErrorMessage(parseProblemDetails(error).message);
    }
  };

  const identity = sessionQuery.data;

  return (
    <Card className="space-y-6 p-6">
      <header className="space-y-1">
        <h1 className="text-xl font-bold tracking-tight">
          OpenCodeReview 登录
        </h1>
        <p className="text-sm text-muted">
          使用现有平台账号或企业 LDAP 账号登录
        </p>
      </header>

      {identity?.username ? (
        <div className="space-y-3 rounded-lg border border-border bg-bg p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">当前已登录：{identity.username}</span>
            {identity.role ? (
              <Badge variant="outline">{identity.role}</Badge>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm">
              <Link href="/overview">进入运行概览</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/agent-reviews">Mastra 评审</Link>
            </Button>
            <Button
              disabled={logoutMutation.isPending}
              onClick={async () => {
                setErrorMessage(null);
                try {
                  await logoutMutation.mutateAsync();
                } catch (err) {
                  setErrorMessage(parseProblemDetails(err).message);
                }
              }}
              size="sm"
              variant="ghost"
            >
              退出登录
            </Button>
          </div>
        </div>
      ) : null}

      {errorMessage ? (
        <p
          className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {errorMessage}
        </p>
      ) : null}

      <form className="space-y-4" onSubmit={onSubmit}>
        <div className="space-y-1.5">
          <label className="block text-sm font-medium" htmlFor="login-username">
            用户名
          </label>
          <Input
            autoComplete="username"
            id="login-username"
            name="username"
            onChange={(e) => setUsername(e.target.value)}
            placeholder="平台账号或 LDAP 用户名"
            required
            type="text"
            value={username}
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-sm font-medium" htmlFor="login-password">
            密码
          </label>
          <Input
            autoComplete="current-password"
            id="login-password"
            name="password"
            onChange={(e) => setPassword(e.target.value)}
            required
            type="password"
            value={password}
          />
        </div>
        <Button
          className="w-full"
          disabled={loginMutation.isPending}
          type="submit"
        >
          {loginMutation.isPending ? '登录中…' : '登录'}
        </Button>
      </form>

      <p className="text-center text-sm text-muted">
        <Link className="font-medium text-accent hover:underline" href="/">
          返回控制台首页
        </Link>
      </p>
    </Card>
  );
}
