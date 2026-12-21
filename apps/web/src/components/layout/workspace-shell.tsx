'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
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
import { DashboardNav } from './dashboard-nav';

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
  const [showSecret, setShowSecret] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const initialField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    initialField.current?.focus();
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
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
          mode === 'users' ? '用户名或密码无效' : '连接失败或管理口令无效',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg p-6">
      <Card className="w-full max-w-[390px] rounded-lg border-border p-[35px] shadow-[0_16px_45px_rgb(0_0_0/0.08)]">
        <div>
          <div className="flex items-center gap-3">
            <div className="grid size-[49px] shrink-0 place-items-center rounded-[7px] border border-accent-border text-accent-text">
              <ShieldCheck aria-hidden="true" className="size-6" />
            </div>
            <h1 className="text-[21px] font-bold">登录 CR 管理台</h1>
          </div>
          <p className="mt-2.5 text-[13px] leading-5 text-muted">
            {mode === 'users'
              ? ldapEnabled
                ? '使用企业 LDAP 账号或本地账号登录。'
                : '使用管理账号登录。'
              : '请输入此设备的管理口令。'}
          </p>
        </div>

        <form className="mt-6" onSubmit={handleSubmit}>
          {mode === 'users' ? (
            <div className="mb-3">
              <label
                className="mb-2 block text-[13px] leading-5 font-bold text-muted"
                htmlFor="gate-username"
              >
                用户名
              </label>
              <div className="relative">
                <UserRound
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3 size-[15px] -translate-y-1/2 text-muted"
                />
                <Input
                  autoComplete="username"
                  className="h-10 rounded-md bg-surface pl-9 text-sm focus:ring-2 focus:ring-accent/20"
                  id="gate-username"
                  onChange={(e) => setUsername(e.target.value)}
                  ref={initialField}
                  required
                  value={username}
                />
              </div>
            </div>
          ) : null}

          <div>
            <label
              className="mb-2 block text-[13px] leading-5 font-bold text-muted"
              htmlFor="gate-secret"
            >
              {mode === 'users' ? '密码' : '管理口令'}
            </label>
            <div className="relative">
              <LockKeyhole
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-[15px] -translate-y-1/2 text-muted"
              />
              <Input
                autoComplete={mode === 'users' ? 'current-password' : 'off'}
                className="h-10 rounded-md bg-surface pr-10 pl-9 text-sm focus:ring-2 focus:ring-accent/20"
                id="gate-secret"
                onChange={(e) => setSecret(e.target.value)}
                ref={mode === 'admin' ? initialField : undefined}
                required
                type={showSecret ? 'text' : 'password'}
                value={secret}
              />
              <Button
                aria-controls="gate-secret"
                aria-label={showSecret ? '隐藏密码' : '显示密码'}
                className="absolute inset-y-px right-px h-auto w-9 rounded-md p-0 text-muted"
                onClick={() => setShowSecret((visible) => !visible)}
                size="icon"
                variant="ghost"
              >
                {showSecret ? (
                  <Eye className="size-[15px]" />
                ) : (
                  <EyeOff className="size-[15px]" />
                )}
              </Button>
            </div>
          </div>

          {error ? (
            <p className="mt-2.5 text-xs text-danger" role="alert">
              {error}
            </p>
          ) : null}

          <Button
            className="mt-5 h-10 w-full rounded-md text-sm"
            disabled={busy}
            type="submit"
          >
            <span>进入管理台</span>
            <ArrowRight className="size-[17px]" />
          </Button>
        </form>
      </Card>
    </div>
  );
}

class LegacyHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function isUnauthorizedFailure(error: unknown): boolean {
  return error instanceof LegacyHttpError && error.status === 401;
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
  const [signedOut, setSignedOut] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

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
    staleTime: 15_000,
    refetchInterval: (query) =>
      query.state.status === 'error' ? 5_000 : 30_000,
    retry: false,
  });

  const authMode = normalizeAuthMode(healthQuery.data?.auth_mode);
  const ldapEnabled = Boolean(healthQuery.data?.ldap_enabled);
  const worker = healthQuery.data?.worker ?? 'unknown';

  const meQuery = useQuery({
    queryKey: ['shell', 'me'],
    enabled: !signedOut && healthQuery.isSuccess && authMode === 'users',
    queryFn: async () => {
      const { data, error, response } = await meApiAuthMeGet({
        client: legacyApiClient,
      });
      if (response?.status === 401) {
        throw new LegacyHttpError(401, '会话已失效');
      }
      if (error !== undefined || data === undefined) {
        throw new LegacyHttpError(
          response?.status ?? 503,
          parseProblemDetails(error).message || '无法验证当前会话',
        );
      }
      const parsed = data as { username?: string; role?: string };
      if (!parsed.username && !parsed.role) {
        throw new LegacyHttpError(401, '未登录');
      }
      return parsed;
    },
    staleTime: 30_000,
    retry: (failureCount, error) =>
      !isUnauthorizedFailure(error) && failureCount < 2,
    retryDelay: 800,
  });

  const sessionExpired = isUnauthorizedFailure(meQuery.error);
  const isAuthenticated =
    authMode === 'dev'
      ? true
      : signedOut
        ? false
        : authMode === 'admin'
          ? adminTokenReady
          : Boolean(meQuery.data) && !sessionExpired;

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

  const blockedAdminRoute =
    healthQuery.isSuccess &&
    isAuthenticated &&
    role !== 'admin' &&
    isAdminOnlyPath(pathname);

  // 非管理员访问管理员专属路径时自动重定向首页
  useEffect(() => {
    if (blockedAdminRoute) {
      router.replace('/');
    }
  }, [blockedAdminRoute, router]);

  const handleLogout = async () => {
    if (loggingOut) return;
    const cancelable = new Event(WORKSPACE_BEFORE_LOGOUT_EVENT, {
      cancelable: true,
    });
    if (!window.dispatchEvent(cancelable)) {
      return;
    }
    setLoggingOut(true);
    setLogoutError('');
    try {
      if (authMode === 'users') {
        const { error, response } = await logoutApiAuthLogoutPost({
          client: legacyApiClient,
        });
        if (error !== undefined && response?.status !== 401) {
          throw error;
        }
      }
      clearLegacyAdminToken();
      setAdminTokenReady(false);
      setSignedOut(true);
      queryClient.removeQueries({
        predicate: (query) =>
          !(query.queryKey[0] === 'shell' && query.queryKey[1] === 'health'),
      });
      queryClient.getMutationCache().clear();
    } catch {
      setLogoutError('退出失败，请重试。');
    } finally {
      setLoggingOut(false);
    }
  };

  // 首次启动无法连通管理服务时的离线兜底页
  if (healthQuery.isError && healthQuery.data === undefined) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg p-6">
        <Card className="w-full max-w-[390px] space-y-4 rounded-lg border-border p-[35px] text-center shadow-[0_16px_45px_rgb(0_0_0/0.08)]">
          <div className="mx-auto grid size-[49px] place-items-center rounded-[7px] border border-accent-border text-accent-text">
            <ShieldCheck aria-hidden="true" className="size-[30px]" />
          </div>
          <h1 className="text-lg font-bold">无法连接管理服务</h1>
          <p className="text-[13px] text-muted">
            本地服务暂不可用，请确认服务已启动后重试。
          </p>
          <Button
            className="w-full"
            onClick={() => void healthQuery.refetch()}
            size="default"
            variant="primary"
          >
            <RefreshCw className="size-[17px]" />
            <span>重新连接</span>
          </Button>
        </Card>
      </div>
    );
  }

  if (loggingOut) {
    return (
      <div
        className="flex min-h-dvh items-center justify-center bg-bg text-sm text-muted"
        role="status"
      >
        正在退出管理台…
      </div>
    );
  }

  // 等待首次健康检查
  if (healthQuery.isPending && healthQuery.data === undefined) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg text-sm text-muted">
        正在连接本地服务…
      </div>
    );
  }

  // 等待 users 会话探测（未显式退出且无缓存时）
  if (
    !signedOut &&
    authMode === 'users' &&
    meQuery.isPending &&
    meQuery.data === undefined
  ) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg text-sm text-muted">
        正在验证管理会话…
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
          setSignedOut(false);
          if (authMode === 'admin') {
            setAdminTokenReady(true);
          } else {
            void queryClient.invalidateQueries({ queryKey: ['shell', 'me'] });
          }
          router.refresh();
        }}
      />
    );
  }

  const reconnecting =
    (healthQuery.isError && healthQuery.data !== undefined) ||
    (meQuery.isError && !sessionExpired && meQuery.data !== undefined);

  const sessionValue: WorkspaceSessionValue = {
    role,
    username,
    authMode,
    ldapEnabled,
    worker,
    reconnecting,
    canEdit: role === 'admin',
    canOperate: role === 'admin' || role === 'reviewer',
    canDelete: role === 'admin',
    canFeedback: role === 'admin' || role === 'reviewer',
    onLogout: handleLogout,
  };

  return (
    <WorkspaceSessionContext.Provider value={sessionValue}>
      {logoutError ? (
        <p
          className="fixed top-4 right-4 z-50 rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger shadow-sm"
          role="alert"
        >
          {logoutError}
        </p>
      ) : null}
      <div className="min-h-dvh bg-bg text-foreground lg:flex">
        <DashboardNav onMobileOpenChange={setMobileNavOpen} />
        <div
          className="min-w-0 flex-1 px-4 pt-[22px] pb-11 outline-none sm:px-[26px] sm:pt-[27px] sm:pb-[55px] lg:px-[38px] lg:pt-8 lg:pb-[72px]"
          id="main-content"
          inert={mobileNavOpen || undefined}
          ref={mainRef}
          tabIndex={-1}
        >
          <div className="mx-auto max-w-[1500px]">
            {blockedAdminRoute ? null : children}
          </div>
        </div>
      </div>
    </WorkspaceSessionContext.Provider>
  );
}
