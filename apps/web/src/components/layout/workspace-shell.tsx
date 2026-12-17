'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, RefreshCw, ShieldCheck } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  type FormEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { WORKSPACE_BEFORE_LOGOUT_EVENT } from '@/components/shared/unsaved-changes-guard';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { parseProblemDetails } from '@/lib/api';
import {
  clearLegacyAdminToken,
  getLegacyAdminToken,
  legacyApiClient,
  setLegacyAdminToken,
} from '@/lib/legacy-api';
import {
  healthApiHealthGet,
  listRepositoriesApiRepositoriesGet,
  loginApiAuthLoginPost,
  logoutApiAuthLogoutPost,
  meApiAuthMeGet,
} from '@/lib/legacy-api-client';
import { DashboardNav, DashboardSubNav } from './dashboard-nav';

export type WorkspaceRole = 'admin' | 'reviewer' | 'reader';
export type LegacyAuthMode = 'dev' | 'admin' | 'users';

export interface WorkspaceSessionValue {
  role: WorkspaceRole;
  username: string;
  authMode: LegacyAuthMode;
  ldapEnabled: boolean;
  worker: string;
  reconnecting: boolean;
  canEdit: boolean;
  canOperate: boolean;
  canDelete: boolean;
  canFeedback: boolean;
  onLogout: () => Promise<void>;
}

const DEFAULT_SESSION: WorkspaceSessionValue = {
  role: 'admin',
  username: '',
  authMode: 'dev',
  ldapEnabled: false,
  worker: 'running',
  reconnecting: false,
  canEdit: true,
  canOperate: true,
  canDelete: true,
  canFeedback: true,
  onLogout: async () => {},
};

const WorkspaceSessionContext =
  createContext<WorkspaceSessionValue>(DEFAULT_SESSION);

export function useWorkspaceSession(): WorkspaceSessionValue {
  return useContext(WorkspaceSessionContext);
}

const ADMIN_ONLY_PREFIXES = [
  '/repositories',
  '/onboarding',
  '/review-rules',
  '/agent',
  '/agent-reviews',
  '/agent-schemes',
  '/operations',
  '/audit-logs',
  '/config-history',
  '/settings',
  '/users',
] as const;

function isAdminOnlyPath(pathname: string): boolean {
  return ADMIN_ONLY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function normalizeRole(raw: unknown): WorkspaceRole {
  if (raw === 'admin' || raw === 'reviewer' || raw === 'reader') return raw;
  return 'reader';
}

function normalizeAuthMode(raw: unknown): LegacyAuthMode {
  if (raw === 'dev' || raw === 'admin' || raw === 'users') return raw;
  return 'users';
}

function AccessGateScreen({
  mode,
  ldapEnabled,
  onAuthenticated,
}: {
  mode: 'admin' | 'users';
  ldapEnabled: boolean;
  onAuthenticated: () => void;
}) {
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'users') {
        const { error: loginError } = await loginApiAuthLoginPost({
          client: legacyApiClient,
          body: { username: username.trim(), password: secret },
        });
        if (loginError !== undefined) throw loginError;
      } else {
        setLegacyAdminToken(secret);
        const { error: probeError } = await listRepositoriesApiRepositoriesGet({
          client: legacyApiClient,
        });
        if (probeError !== undefined) {
          clearLegacyAdminToken();
          throw probeError;
        }
      }
      onAuthenticated();
    } catch (failure) {
      const detail = parseProblemDetails(failure).message;
      if (mode === 'users' && detail.includes('LDAP')) {
        setError(detail);
      } else {
        setError(
          mode === 'users'
            ? detail || '用户名或密码无效'
            : '连接失败或管理口令无效',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg p-6">
      <Card className="w-full max-w-sm space-y-5 p-6 shadow-sm">
        <div className="space-y-2 text-center">
          <div className="mx-auto grid size-12 place-items-center rounded-xl border border-accent/35 bg-accent/10 text-accent">
            <ShieldCheck className="size-6" />
          </div>
          <p className="text-xs font-medium text-muted">运行控制台</p>
          <h1 className="text-xl font-bold tracking-tight">CR 管理台</h1>
          <p className="text-xs text-muted">
            {mode === 'users'
              ? ldapEnabled
                ? '使用企业 LDAP 账号或本地账号登录。'
                : '使用管理账号登录。'
              : '请输入此设备的管理口令。'}
          </p>
        </div>

        <form className="space-y-4" onSubmit={handleSubmit}>
          {mode === 'users' ? (
            <div className="space-y-1.5">
              <label
                className="block text-xs font-medium text-foreground"
                htmlFor="gate-username"
              >
                用户名
              </label>
              <Input
                autoComplete="username"
                id="gate-username"
                onChange={(e) => setUsername(e.target.value)}
                required
                value={username}
              />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label
              className="block text-xs font-medium text-foreground"
              htmlFor="gate-secret"
            >
              {mode === 'users' ? '密码' : '管理口令'}
            </label>
            <Input
              autoComplete={mode === 'users' ? 'current-password' : 'off'}
              id="gate-secret"
              onChange={(e) => setSecret(e.target.value)}
              required
              type="password"
              value={secret}
            />
          </div>

          {error ? (
            <p
              className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
              role="alert"
            >
              {error}
            </p>
          ) : null}

          <Button className="w-full" disabled={busy} type="submit">
            <span>{busy ? '正在验证…' : '进入管理台'}</span>
            <ArrowRight className="size-4" />
          </Button>
        </form>
      </Card>
    </div>
  );
}

/** 1:1 对齐 8781 的全局会话外壳：支持 dev/admin/users+LDAP 三模式鉴权、断网容错与管理路由守卫。 */
export function WorkspaceShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const mainRef = useRef<HTMLDivElement>(null);
  const [adminTokenReady, setAdminTokenReady] = useState(
    () => getLegacyAdminToken().length > 0,
  );

  const healthQuery = useQuery({
    queryKey: ['shell', 'health'],
    queryFn: async () => {
      const { data, error } = await healthApiHealthGet({
        client: legacyApiClient,
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('管理服务健康探针无响应');
      }
      return data as {
        status?: string;
        auth_mode?: string;
        ldap_enabled?: boolean;
        worker?: string;
      };
    },
    staleTime: 10_000,
    refetchInterval: 30_000,
    retry: false,
  });

  const authMode = normalizeAuthMode(healthQuery.data?.auth_mode);
  const ldapEnabled = Boolean(healthQuery.data?.ldap_enabled);
  const worker = healthQuery.data?.worker ?? 'unknown';

  const meQuery = useQuery({
    queryKey: ['shell', 'me'],
    enabled: healthQuery.isSuccess && authMode === 'users',
    queryFn: async () => {
      const { data, error } = await meApiAuthMeGet({ client: legacyApiClient });
      if (error !== undefined || data === undefined) {
        return null;
      }
      const parsed = data as { username?: string; role?: string };
      if (!parsed.username && !parsed.role) return null;
      return parsed;
    },
    staleTime: 30_000,
    retry: false,
  });

  const isAuthenticated =
    authMode === 'dev'
      ? true
      : authMode === 'admin'
        ? adminTokenReady
        : Boolean(meQuery.data);

  const role: WorkspaceRole =
    authMode === 'dev' || authMode === 'admin'
      ? 'admin'
      : normalizeRole(meQuery.data?.role);

  const username =
    authMode === 'dev'
      ? '本机开发'
      : authMode === 'admin'
        ? '管理员'
        : (meQuery.data?.username ?? '');

  const previousPathRef = useRef(pathname);
  // 路由切换时聚焦主内容区（无障碍焦点管理）
  useEffect(() => {
    if (previousPathRef.current === pathname) return;
    previousPathRef.current = pathname;
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  // 非管理员访问管理员专属路径时自动重定向首页
  useEffect(() => {
    if (
      healthQuery.isSuccess &&
      isAuthenticated &&
      role !== 'admin' &&
      isAdminOnlyPath(pathname)
    ) {
      router.replace('/');
    }
  }, [healthQuery.isSuccess, isAuthenticated, pathname, role, router]);

  const handleLogout = async () => {
    const cancelable = new Event(WORKSPACE_BEFORE_LOGOUT_EVENT, {
      cancelable: true,
    });
    if (!window.dispatchEvent(cancelable)) {
      return;
    }
    if (authMode === 'users') {
      try {
        await logoutApiAuthLogoutPost({ client: legacyApiClient });
      } catch {
        // 忽略退出异常，强制清理前端缓存
      }
    }
    clearLegacyAdminToken();
    setAdminTokenReady(false);
    await queryClient.invalidateQueries({ queryKey: ['shell', 'me'] });
    queryClient.clear();
  };

  // 首次启动无法连通管理服务时的离线兜底页
  if (healthQuery.isError && healthQuery.data === undefined) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg p-6">
        <Card className="w-full max-w-md space-y-4 p-6 text-center">
          <h1 className="text-lg font-bold">无法连接管理服务</h1>
          <p className="text-xs text-muted">
            {parseProblemDetails(healthQuery.error).message}
          </p>
          <Button
            onClick={() => void healthQuery.refetch()}
            size="sm"
            variant="primary"
          >
            <RefreshCw className="size-3.5" />
            <span>重新连接</span>
          </Button>
        </Card>
      </div>
    );
  }

  // 等待首次健康检查或 users 会话探测
  if (
    healthQuery.isPending ||
    (authMode === 'users' && meQuery.isPending && meQuery.data === undefined)
  ) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg text-sm text-muted">
        正在连接 CR 管理台…
      </div>
    );
  }

  // 未登录时直接展示 1:1 鉴权入口（不渲染受保护工作台）
  if (!isAuthenticated && (authMode === 'users' || authMode === 'admin')) {
    return (
      <AccessGateScreen
        ldapEnabled={ldapEnabled}
        mode={authMode}
        onAuthenticated={() => {
          if (authMode === 'admin') {
            setAdminTokenReady(true);
          } else {
            void meQuery.refetch();
          }
          router.refresh();
        }}
      />
    );
  }

  const sessionValue: WorkspaceSessionValue = {
    role,
    username,
    authMode,
    ldapEnabled,
    worker,
    reconnecting: healthQuery.isError && healthQuery.data !== undefined,
    canEdit: role === 'admin',
    canOperate: role === 'admin' || role === 'reviewer',
    canDelete: role === 'admin',
    canFeedback: role === 'admin' || role === 'reviewer',
    onLogout: handleLogout,
  };

  return (
    <WorkspaceSessionContext.Provider value={sessionValue}>
      <div className="min-h-dvh bg-bg text-foreground lg:flex">
        <DashboardNav />
        <div
          className="min-w-0 flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8"
          id="main-content"
          ref={mainRef}
          tabIndex={-1}
        >
          <div className="mx-auto max-w-6xl">
            <DashboardSubNav />
            {children}
          </div>
        </div>
      </div>
    </WorkspaceSessionContext.Provider>
  );
}
