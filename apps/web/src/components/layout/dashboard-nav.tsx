'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Bot,
  GitPullRequest,
  History,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  MessageSquarePlus,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ScrollText,
  Settings2,
  ShieldCheck,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  alertsApiAlertsGet,
  healthApiHealthGet,
  listIssuesApiFeedbackGet,
  logoutApiAuthLogoutPost,
  meApiAuthMeGet,
} from '@/lib/legacy-api-client';
import { cn } from '@/lib/utils';

const SIDEBAR_COLLAPSE_KEY = 'ocr.sidebar.collapsed';
const THEME_STORAGE_KEY = 'ocr.theme';

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
}

const PRIMARY_LINKS: readonly NavItem[] = [
  { href: '/', label: '项目总览', icon: LayoutDashboard },
  { href: '/jobs', label: '评审任务', icon: Activity },
  { href: '/feedback', label: '优化反馈', icon: MessageSquarePlus },
];

const MANAGEMENT_LINKS: readonly NavItem[] = [
  { href: '/repositories', label: '项目配置', icon: GitPullRequest },
  { href: '/settings', label: '评审规则', icon: ScrollText },
  { href: '/agent-reviews', label: '自建 Agent', icon: Bot },
  { href: '/operations', label: '运行监控', icon: Wrench },
  { href: '/audit-logs', label: '操作日志', icon: History },
  { href: '/users', label: '系统设置', icon: Settings2 },
];

interface SubNavGroup {
  match: (pathname: string) => boolean;
  items: ReadonlyArray<{ href: string; label: string }>;
}

const SUB_NAV_GROUPS: readonly SubNavGroup[] = [
  {
    match: (p) =>
      p.startsWith('/jobs') ||
      p.startsWith('/findings') ||
      p.startsWith('/issues') ||
      p.startsWith('/premerge'),
    items: [
      { href: '/jobs', label: '评审任务' },
      { href: '/findings', label: '评审发现' },
      { href: '/issues', label: '待跟进问题' },
      { href: '/premerge', label: '预合入评审' },
    ],
  },
  {
    match: (p) =>
      p.startsWith('/agent-reviews') || p.startsWith('/agent-schemes'),
    items: [
      { href: '/agent-reviews', label: 'Mastra 异步评审' },
      { href: '/agent-schemes', label: 'Agent 评审方案' },
    ],
  },
  {
    match: (p) => p.startsWith('/operations') || p.startsWith('/events'),
    items: [
      { href: '/operations', label: '运行监控' },
      { href: '/events', label: '事件中心' },
    ],
  },
  {
    match: (p) => p.startsWith('/settings') || p.startsWith('/users'),
    items: [
      { href: '/settings', label: '系统与规则设置' },
      { href: '/users', label: '用户与 LDAP' },
    ],
  },
];

/** 对齐 8781 子路由归属映射，避免进入关联子页时左侧导航全灭。 */
export function isSidebarItemActive(href: string, pathname: string): boolean {
  if (href === '/') return pathname === '/' || pathname === '/overview';
  if (href === '/jobs') {
    return (
      pathname.startsWith('/jobs') ||
      pathname.startsWith('/findings') ||
      pathname.startsWith('/issues') ||
      pathname.startsWith('/premerge')
    );
  }
  if (href === '/repositories') {
    return (
      pathname.startsWith('/repositories') || pathname.startsWith('/onboarding')
    );
  }
  if (href === '/agent-reviews') {
    return (
      pathname.startsWith('/agent-reviews') ||
      pathname.startsWith('/agent-schemes')
    );
  }
  if (href === '/operations') {
    return pathname.startsWith('/operations') || pathname.startsWith('/events');
  }
  if (href === '/users') {
    return pathname.startsWith('/users');
  }
  if (href === '/settings') {
    return pathname.startsWith('/settings');
  }
  return pathname.startsWith(href);
}

/** 1:1 对齐 8781 的左侧可折叠侧边栏与底部运行状态栏（默认浅色主题，支持暗色切换）。 */
export function DashboardNav() {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === '1');
      const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (savedTheme === 'dark') {
        document.documentElement.dataset.theme = 'dark';
        setDark(true);
      } else {
        delete document.documentElement.dataset.theme;
        setDark(false);
      }
    } catch {
      // 忽略受限存储环境
    }
  }, []);

  const healthQuery = useQuery({
    queryKey: ['shell', 'health'],
    queryFn: async () => {
      const { data } = await healthApiHealthGet({ client: legacyApiClient });
      return data as
        | { status?: string; auth_mode?: string; worker?: string }
        | undefined;
    },
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: false,
  });

  const meQuery = useQuery({
    queryKey: ['shell', 'me'],
    queryFn: async () => {
      const { data, error } = await meApiAuthMeGet({ client: legacyApiClient });
      if (error !== undefined || data === undefined) return null;
      return data as { username?: string; role?: string };
    },
    staleTime: 30_000,
    retry: false,
  });

  const role = meQuery.data?.role;
  const showManagement = role === undefined || role === 'admin';

  const alertsQuery = useQuery({
    queryKey: ['shell', 'alerts'],
    enabled: role === 'admin',
    queryFn: async () => {
      const { data } = await alertsApiAlertsGet({ client: legacyApiClient });
      return data as
        | {
            states?: Array<{ active?: number | boolean }>;
            deliveries?: Array<{ status?: string }>;
          }
        | undefined;
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });

  const feedbackPendingQuery = useQuery({
    queryKey: ['shell', 'feedback-pending'],
    enabled: role === 'admin',
    queryFn: async () => {
      const { data } = await listIssuesApiFeedbackGet({
        client: legacyApiClient,
        query: { status: 'pending_review', page: 1, page_size: 1 },
      });
      return data as { status_counts?: Record<string, number> } | undefined;
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });

  const logoutMutation = useMutation({
    mutationFn: async () => {
      await logoutApiAuthLogoutPost({ client: legacyApiClient });
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: ['shell', 'me'] });
      router.push('/login');
      router.refresh();
    },
  });

  const workerRunning = healthQuery.data?.worker === 'running';
  const hasActiveAlert = Boolean(
    alertsQuery.data?.states?.some((item) => Boolean(item.active)) ||
      alertsQuery.data?.deliveries?.some((item) => item.status === 'failed'),
  );
  const pendingFeedbackCount =
    feedbackPendingQuery.data?.status_counts?.pending_review ?? 0;

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSE_KEY, next ? '1' : '0');
      } catch {
        // 忽略受限存储环境
      }
      return next;
    });
  };

  const toggleTheme = () => {
    setDark((prev) => {
      const next = !prev;
      try {
        if (next) {
          document.documentElement.dataset.theme = 'dark';
          window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
        } else {
          delete document.documentElement.dataset.theme;
          window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
        }
      } catch {
        // 忽略受限存储环境
      }
      return next;
    });
  };

  const displayUser = meQuery.data?.username?.trim() || '未登录';
  const roleSuffix =
    role === 'reviewer' ? ' · 普通研发' : role === 'reader' ? ' · 只读' : '';
  const statusLabel =
    healthQuery.data === undefined
      ? '状态检测中'
      : workerRunning
        ? 'Worker 运行中'
        : 'Worker 未运行';

  const showCollapsed = collapsed && !mobileOpen;

  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = isSidebarItemActive(item.href, pathname);
    const alertTitle =
      item.href === '/operations'
        ? healthQuery.data !== undefined && !workerRunning
          ? 'Worker 未运行'
          : hasActiveAlert
            ? '存在活跃告警或投递失败'
            : undefined
        : item.href === '/feedback' && pendingFeedbackCount > 0
          ? `${pendingFeedbackCount} 条待审核反馈`
          : undefined;

    return (
      <Link
        aria-current={active ? 'page' : undefined}
        aria-label={item.label}
        className={cn(
          'relative flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] font-medium transition-colors',
          showCollapsed && 'justify-center px-0',
          active
            ? 'bg-accent/10 font-semibold text-accent'
            : 'text-foreground hover:bg-bg',
        )}
        href={item.href}
        key={item.href}
        onClick={() => setMobileOpen(false)}
        title={alertTitle ? `${item.label} · ${alertTitle}` : item.label}
      >
        {active ? (
          <span
            aria-hidden="true"
            className="absolute inset-y-2 left-0 w-[3px] rounded-r bg-accent"
          />
        ) : null}
        <span className="relative inline-flex shrink-0 items-center justify-center">
          <Icon aria-hidden="true" className="size-[17px]" />
          {alertTitle && showCollapsed ? (
            <span
              aria-label={alertTitle}
              className="absolute -top-0.5 -right-1 size-1.5 rounded-full bg-destructive ring-2 ring-surface"
              role="img"
            />
          ) : null}
        </span>
        {showCollapsed ? null : <span className="truncate">{item.label}</span>}
        {alertTitle && !showCollapsed ? (
          <span
            aria-label={alertTitle}
            className="ml-auto size-1.5 shrink-0 rounded-full bg-destructive"
            role="img"
            title={alertTitle}
          />
        ) : null}
      </Link>
    );
  };

  return (
    <>
      {/* 移动端顶部栏 */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-surface px-4 py-2.5 lg:hidden">
        <Link
          className="flex items-center gap-2 font-bold text-foreground"
          href="/"
        >
          <span className="grid size-8 place-items-center rounded-lg border border-accent/40 bg-accent/10 text-accent">
            <ShieldCheck className="size-4" />
          </span>
          <span className="text-sm">CR 管理台</span>
        </Link>
        <button
          aria-expanded={mobileOpen}
          aria-label="打开导航"
          className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-foreground hover:bg-bg"
          onClick={() => setMobileOpen(true)}
          type="button"
        >
          <Menu className="size-5" />
        </button>
      </header>

      {mobileOpen ? (
        <button
          aria-label="关闭导航"
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={() => setMobileOpen(false)}
          type="button"
        />
      ) : null}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex h-dvh shrink-0 flex-col border-r border-border bg-surface px-2.5 pt-4 pb-3.5 text-foreground transition-all lg:sticky lg:top-0 lg:z-10',
          showCollapsed ? 'w-16' : 'w-[212px]',
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
        )}
      >
        <div
          className={cn(
            'flex min-h-9 items-center justify-between gap-1',
            showCollapsed && 'flex-col gap-2',
          )}
        >
          <Link
            className="flex min-w-0 items-center gap-2 px-0.5 text-[13.5px] font-bold leading-tight"
            href="/"
            title="CR 管理台"
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-accent/35 bg-accent/10 text-accent">
              <ShieldCheck className="size-[18px]" />
            </span>
            {showCollapsed ? null : (
              <span className="truncate">
                CR
                <strong className="block text-[11.5px] font-medium text-muted">
                  管理台
                </strong>
              </span>
            )}
          </Link>

          <button
            aria-label={showCollapsed ? '展开侧边栏' : '收起侧边栏'}
            className="hidden size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-bg hover:text-foreground lg:inline-flex"
            onClick={toggleCollapsed}
            title={showCollapsed ? '展开侧边栏' : '收起侧边栏'}
            type="button"
          >
            {showCollapsed ? (
              <PanelLeftOpen className="size-4" />
            ) : (
              <PanelLeftClose className="size-4" />
            )}
          </button>

          <button
            aria-label="关闭导航"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-bg hover:text-foreground lg:hidden"
            onClick={() => setMobileOpen(false)}
            type="button"
          >
            <X className="size-4" />
          </button>
        </div>

        <nav
          aria-label="主导航"
          className="mt-4 flex flex-1 flex-col gap-0.5 overflow-y-auto"
        >
          <div className="flex flex-col gap-0.5">
            {PRIMARY_LINKS.map(renderItem)}
          </div>
          {showManagement ? (
            <>
              <hr className="my-2.5 border-0 border-t border-border" />
              <div className="flex flex-col gap-0.5">
                {MANAGEMENT_LINKS.map(renderItem)}
              </div>
            </>
          ) : null}
        </nav>

        <div
          className={cn(
            'mt-auto flex min-h-9 items-center gap-2 border-t border-border pt-3 text-xs text-muted',
            showCollapsed && 'flex-col justify-center gap-1.5',
          )}
          title={`${displayUser}${roleSuffix} · ${statusLabel}`}
        >
          <span
            aria-label={statusLabel}
            className={cn(
              'inline-block size-2 shrink-0 rounded-full',
              workerRunning ? 'bg-success' : 'bg-destructive',
            )}
            role="img"
          />
          {showCollapsed ? null : (
            <span className="min-w-0 flex-1 truncate">
              {displayUser}
              {roleSuffix}
            </span>
          )}
          <div className="flex items-center gap-0.5">
            <button
              aria-label={dark ? '切换浅色主题' : '切换深色主题'}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-bg hover:text-foreground"
              onClick={toggleTheme}
              title={dark ? '切换浅色主题' : '切换深色主题'}
              type="button"
            >
              {dark ? (
                <Sun className="size-3.5" />
              ) : (
                <Moon className="size-3.5" />
              )}
            </button>
            {meQuery.data?.username ? (
              <button
                aria-label="退出管理台"
                className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-bg hover:text-foreground"
                disabled={logoutMutation.isPending}
                onClick={() => logoutMutation.mutate()}
                title="退出管理台"
                type="button"
              >
                <LogOut className="size-3.5" />
              </button>
            ) : (
              <Link
                aria-label="登录管理台"
                className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-bg hover:text-foreground"
                href="/login"
                title="登录管理台"
              >
                <LogIn className="size-3.5" />
              </Link>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}

/** 关联子页面顶部上下文切换条（保持左侧导航仅 9 个一级项的清爽结构）。 */
export function DashboardSubNav() {
  const pathname = usePathname();
  const group = SUB_NAV_GROUPS.find((item) => item.match(pathname));
  if (group === undefined) return null;

  return (
    <div className="mb-5 flex flex-wrap items-center gap-1 border-b border-border pb-2.5">
      {group.items.map((item) => {
        const active =
          pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            className={cn(
              'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              active
                ? 'bg-accent/10 font-semibold text-accent'
                : 'text-muted hover:bg-surface hover:text-foreground',
            )}
            href={item.href}
            key={item.href}
          >
            {item.label}
          </Link>
        );
      })}
    </div>
  );
}
