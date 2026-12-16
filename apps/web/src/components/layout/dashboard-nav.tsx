'use client';

import {
  Activity,
  Bot,
  FileCode2,
  Layers,
  ListChecks,
  ShieldAlert,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { href: '/overview', label: '运行概览', icon: Activity },
  { href: '/jobs', label: '评审任务', icon: ListChecks },
  { href: '/findings', label: 'Findings', icon: ShieldAlert },
  { href: '/agent-reviews', label: 'Mastra 评审', icon: FileCode2 },
  { href: '/agent-schemes', label: 'Agent 方案', icon: Bot },
] as const;

/** 管理台侧边与顶部导航叶子组件。 */
export function DashboardNav() {
  const pathname = usePathname();

  return (
    <header className="border-b border-border bg-surface/80 backdrop-blur-sm">
      <div
        className={cn(
          'mx-auto flex max-w-6xl items-center justify-between gap-4',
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
        <nav aria-label="主导航" className="flex items-center gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname.startsWith(item.href);
            return (
              <Link
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5',
                  'text-sm font-medium transition-colors',
                  active
                    ? 'bg-secondary text-foreground'
                    : 'text-muted hover:bg-secondary/60 hover:text-foreground',
                )}
                href={item.href}
                key={item.href}
              >
                <Icon className="size-4" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
