'use client';

import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Bot,
  GitPullRequest,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  ScrollText,
  Settings2,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  alertsApiAlertsGet,
  listIssuesApiFeedbackGet,
} from '@/lib/legacy-api-client';
import { cn } from '@/lib/utils';
import { useWorkspaceSession } from './workspace-shell';

const SIDEBAR_COLLAPSE_KEY = 'ocr.sidebar.collapsed';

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
  { href: '/review-rules', label: '评审规则', icon: ScrollText },
  { href: '/agent', label: '自建 Agent', icon: Bot },
  { href: '/operations', label: '运行监控', icon: Wrench },
  { href: '/audit-logs', label: '操作日志', icon: History },
  { href: '/settings', label: '系统设置', icon: Settings2 },
];

/** 1:1 对齐 8781 子路由归属映射，避免进入关联子页时左侧导航全灭。 */
export function isSidebarItemActive(href: string, pathname: string): boolean {
  if (href === '/') return pathname === '/' || pathname === '/overview';
  if (href === '/jobs') {
    return pathname.startsWith('/jobs') || pathname.startsWith('/premerge');
  }
  if (href === '/repositories') {
    return (
      pathname.startsWith('/repositories') || pathname.startsWith('/onboarding')
    );
  }
  if (href === '/review-rules') {
    return pathname.startsWith('/review-rules');
  }
  if (href === '/agent') {
    return (
      pathname.startsWith('/agent') ||
      pathname.startsWith('/agent-reviews') ||
      pathname.startsWith('/agent-schemes')
    );
  }
  if (href === '/operations') {
    return (
      pathname.startsWith('/operations') ||
      pathname.startsWith('/config-history')
    );
  }
  if (href === '/settings') {
    return pathname.startsWith('/settings') || pathname.startsWith('/users');
  }
  return pathname.startsWith(href);
}

/** 1:1 对齐 8781 的左侧可折叠侧边栏与底部运行状态栏（默认浅色主题，支持暗色切换）。 */
export function DashboardNav({
  onMobileOpenChange,
}: {
  onMobileOpenChange?: (open: boolean) => void;
}) {
  const pathname = usePathname();
  const session = useWorkspaceSession();
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const updateMobileOpen = (open: boolean, restoreFocus = false) => {
    setMobileOpen(open);
    onMobileOpenChange?.(open);
    if (!open && restoreFocus) {
      menuButtonRef.current?.focus();
    }
  };

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === '1');
    } catch {
      // 忽略受限存储环境
    }
  }, []);

  useEffect(() => {
    if (pathname) {
      setMobileOpen(false);
      onMobileOpenChange?.(false);
    }
  }, [pathname, onMobileOpenChange]);

  useEffect(() => {
    if (!mobileOpen) return;
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => {
      if (desktop.matches) {
        setMobileOpen(false);
        onMobileOpenChange?.(false);
      }
    };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, [mobileOpen, onMobileOpenChange]);

  useEffect(() => {
    if (!mobileOpen) return;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
        onMobileOpenChange?.(false);
        menuButtonRef.current?.focus();
        return;
      }
      if (event.key === 'Tab') {
        const focusable = Array.from(
          sidebarRef.current?.querySelectorAll<HTMLElement>(
            'button, a[href]',
          ) ?? [],
        ).filter(
          (node) =>
            node.getClientRects().length > 0 &&
            !node.matches(":disabled, [tabindex='-1']"),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onMobileOpenChange]);

  const isAdmin = session.role === 'admin';

  const alertsQuery = useQuery({
    queryKey: ['shell', 'alerts'],
    enabled: isAdmin,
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
    enabled: isAdmin,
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

  const workerRunning = session.worker === 'running';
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

  const displayUser = session.username || '管理员';
  const roleSuffix =
    session.role === 'reviewer'
      ? ' · 普通研发'
      : session.role === 'reader'
        ? ' · 只读'
        : '';
  const statusLabel = session.reconnecting
    ? '服务重连中…'
    : workerRunning
      ? 'Worker 运行中'
      : 'Worker 未运行';

  const showCollapsed = collapsed && !mobileOpen;

  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = isSidebarItemActive(item.href, pathname);
    const alertTitle =
      item.href === '/operations'
        ? !workerRunning
          ? 'Worker 未运行'
          : hasActiveAlert
            ? '存在活跃告警或告警发送失败'
            : undefined
        : item.href === '/feedback' && pendingFeedbackCount > 0
          ? `${pendingFeedbackCount} 条待审核反馈`
          : undefined;

    return (
      <Link
        aria-current={active ? 'page' : undefined}
        aria-label={item.label}
        className={cn(
          'relative flex min-h-[38px] items-center gap-2.5 rounded-[7px] px-2.5 text-[13.5px] font-medium transition-colors',
          showCollapsed && 'justify-center px-0',
          active
            ? 'bg-accent-soft font-semibold text-accent'
            : 'text-foreground hover:bg-bg',
        )}
        href={item.href}
        key={item.href}
        onClick={() => updateMobileOpen(false)}
        title={alertTitle ? `${item.label} · ${alertTitle}` : item.label}
      >
        {active ? (
          <span
            aria-hidden="true"
            className={cn(
              'absolute inset-y-2 w-[3px] rounded-r bg-accent',
              showCollapsed ? 'left-0.5' : 'left-0',
            )}
          />
        ) : null}
        <span className="relative inline-flex shrink-0 items-center justify-center">
          <Icon aria-hidden="true" className="size-[18px]" />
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
            className="ml-auto size-1.5 shrink-0 rounded-full bg-destructive ring-2 ring-surface"
            role="img"
            title={alertTitle}
          />
        ) : null}
      </Link>
    );
  };

  return (
    <>
      <header className="sticky top-0 z-30 flex h-[60px] items-center justify-between border-b border-border bg-surface px-4 sm:px-5 lg:hidden">
        <Link
          className="flex items-center gap-2 font-bold text-foreground"
          href="/"
        >
          <span className="grid size-8 place-items-center rounded-lg border border-accent-border bg-accent-soft text-accent">
            <ShieldCheck className="size-5" />
          </span>
          <span className="text-sm leading-tight">
            CR
            <span className="block text-xs font-medium text-muted">管理台</span>
          </span>
        </Link>
        <button
          aria-controls="sidebar-navigation"
          aria-expanded={mobileOpen}
          aria-label="打开导航"
          className="inline-flex size-11 items-center justify-center rounded-md border border-input text-muted hover:bg-bg"
          onClick={() => updateMobileOpen(true)}
          ref={menuButtonRef}
          tabIndex={mobileOpen ? -1 : 0}
          type="button"
        >
          <Menu className="size-5" />
        </button>
      </header>

      {mobileOpen ? (
        <button
          aria-label="关闭导航"
          className="fixed inset-0 z-40 bg-black/45 lg:hidden"
          onClick={() => updateMobileOpen(false, true)}
          tabIndex={-1}
          type="button"
        />
      ) : null}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex h-dvh shrink-0 flex-col border-r border-border bg-surface px-2.5 pt-[18px] pb-[14px] text-foreground transition-all lg:sticky lg:top-0 lg:z-10',
          showCollapsed ? 'w-16' : 'w-[min(290px,84vw)] lg:w-[212px]',
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
        )}
        id="sidebar-navigation"
        ref={sidebarRef}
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
            <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-accent-border bg-accent-soft text-accent">
              <ShieldCheck className="size-5" />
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
              <PanelLeftOpen className="size-[17px]" />
            ) : (
              <PanelLeftClose className="size-[17px]" />
            )}
          </button>

          <button
            aria-label="关闭导航"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-bg hover:text-foreground lg:hidden"
            onClick={() => updateMobileOpen(false, true)}
            ref={closeButtonRef}
            type="button"
          >
            <X className="size-5" />
          </button>
        </div>

        <nav
          aria-label="主导航"
          className="mt-[18px] flex flex-1 flex-col gap-0.5 overflow-y-auto"
        >
          <div className="flex flex-col gap-0.5">
            {PRIMARY_LINKS.map(renderItem)}
          </div>
          {isAdmin ? (
            <>
              <hr className="mx-2 my-2.5 border-0 border-t border-border" />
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
              'inline-block size-[7px] shrink-0 rounded-full',
              workerRunning && !session.reconnecting
                ? 'bg-success'
                : 'bg-destructive shadow-[0_0_0_2px_rgba(255,77,79,0.18)]',
            )}
            role="img"
          />
          {showCollapsed ? null : (
            <span className="min-w-0 flex-1 truncate">
              {session.reconnecting
                ? '服务重连中…'
                : `${displayUser}${roleSuffix}`}
            </span>
          )}
          {session.authMode !== 'dev' ? (
            <button
              aria-label="退出管理台"
              className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-bg hover:text-foreground"
              onClick={() => void session.onLogout()}
              title="退出管理台"
              type="button"
            >
              <LogOut className="size-4" />
            </button>
          ) : null}
        </div>
      </aside>
    </>
  );
}
