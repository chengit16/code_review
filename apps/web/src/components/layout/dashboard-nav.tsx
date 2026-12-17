'use client';

import {
  Activity,
  Bot,
  FileCode2,
  FolderGit2,
  GitPullRequest,
  History,
  Layers,
  ListChecks,
  LogIn,
  MessageSquareText,
  Radio,
  ServerCog,
  Settings,
  ShieldAlert,
  Users,
  Wrench,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { href: '/overview', label: '概览', icon: Activity },
  { href: '/jobs', label: '任务', icon: ListChecks },
  { href: '/findings', label: 'Findings', icon: ShieldAlert },
  { href: '/issues', label: '问题', icon: Wrench },
  { href: '/feedback', label: '反馈', icon: MessageSquareText },
  { href: '/premerge', label: '预合入', icon: GitPullRequest },
  { href: '/events', label: '事件', icon: Radio },
  { href: '/agent-reviews', label: 'Mastra 评审', icon: FileCode2 },
  { href: '/agent-schemes', label: 'Agent 方案', icon: Bot },
  { href: '/repositories', label: '仓库', icon: FolderGit2 },
  { href: '/settings', label: '设置', icon: Settings },
  { href: '/operations', label: '运维', icon: ServerCog },
  { href: '/users', label: '用户', icon: Users },
  { href: '/audit-logs', label: '审计', icon: History },
] as const;

/** 全量混合控制台顶部导航。 */
export function DashboardNav() {
  const pathname = usePathname();

  return (
    <header className="border-b border-border bg-surface/80 backdrop-blur-sm">
      <div
        className={cn(
          'mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3',
          'px-6 py-3',
        )}
      >
        <Link
          className="flex items-center gap-2 font-semibold text-foreground"
          href="/"
        >
          <Layers className="size-4 text-accent" />
          <span>OpenCodeReview</span>
        </Link>
        <nav aria-label="主导航" className="flex flex-wrap items-center gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname.startsWith(item.href);
            return (
              <Link
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5',
                  'text-xs font-medium transition-colors',
                  active
                    ? 'bg-secondary text-foreground'
                    : 'text-muted hover:bg-secondary/60 hover:text-foreground',
                )}
                href={item.href}
                key={item.href}
              >
                <Icon className="size-3.5" />
                <span>{item.label}</span>
              </Link>
            );
          })}
          <Link
            className="ml-1 inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary/60"
            href="/login"
          >
            <LogIn className="size-3.5" />
            <span>登录</span>
          </Link>
        </nav>
      </div>
    </header>
  );
}
