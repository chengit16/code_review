import Link from 'next/link';
import { cn } from '@/lib/utils';

const sections = [
  { href: '/jobs', label: '任务列表' },
  { href: '/findings', label: '评审发现' },
  { href: '/issues', label: '历史问题' },
  { href: '/events', label: '合并事件' },
] as const;

export function ReviewWorkbenchNav({
  current,
}: {
  current: (typeof sections)[number]['href'];
}) {
  return (
    <nav
      aria-label="评审工作台"
      className="flex flex-wrap gap-x-6 border-b border-border"
    >
      {sections.map(({ href, label }) => (
        <Link
          aria-current={href === current ? 'page' : undefined}
          className={cn(
            '-mb-px border-b-2 border-transparent px-0.5 py-3 text-sm text-muted hover:text-accent',
            href === current && 'border-accent font-semibold text-accent',
          )}
          href={href}
          key={href}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
