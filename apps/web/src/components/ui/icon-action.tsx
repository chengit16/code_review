'use client';

import Link from 'next/link';
import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** 独立图标按钮原语（桌面 40×40，小号 32×32，移动端 44×44，含悬停/聚焦提示）。 */
export function IconAction({
  label,
  hint,
  icon,
  size = 'default',
  className,
  disabled,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  label: string;
  hint?: string;
  icon: ReactNode;
  size?: 'default' | 'sm';
}) {
  const tooltip = hint ?? label;
  return (
    <span className="inline-flex shrink-0" title={tooltip}>
      <button
        aria-label={label}
        className={cn(
          'inline-flex items-center justify-center rounded-md border border-input bg-surface text-foreground',
          'transition-colors hover:border-accent hover:text-accent',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          'disabled:pointer-events-none disabled:opacity-50',
          size === 'sm' ? 'size-11 sm:size-8' : 'size-11 sm:size-10',
          className,
        )}
        disabled={disabled}
        title={tooltip}
        type="button"
        {...props}
      >
        <span
          aria-hidden="true"
          className="inline-flex items-center justify-center"
        >
          {icon}
        </span>
      </button>
    </span>
  );
}

/** 表格操作列图标容器（统一 30×30 图标按钮，不换行）。 */
export function TableIconActions({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn('inline-flex flex-nowrap items-center gap-1', className)}
    >
      {children}
    </div>
  );
}

/** 表格操作列分隔线（危险操作前使用）。 */
export function TableIconDivider() {
  return (
    <span
      aria-hidden="true"
      className="mx-0.5 inline-block h-3.5 w-px shrink-0 bg-border"
    />
  );
}

const tableIconBaseClass = cn(
  'inline-flex size-[30px] min-h-[30px] min-w-[30px] shrink-0 items-center justify-center',
  'rounded-[6px] p-0 text-[#4b5563] transition-colors',
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  'disabled:cursor-not-allowed disabled:opacity-40',
);

/** 表格行 30×30 图标操作按钮。 */
export function TableIconButton({
  label,
  hint,
  icon,
  tone = 'default',
  active = false,
  className,
  disabled,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  label: string;
  hint?: string;
  icon: ReactNode;
  tone?: 'default' | 'primary' | 'danger';
  active?: boolean;
}) {
  const tooltip = hint ?? label;
  return (
    <span className="inline-flex shrink-0" title={tooltip}>
      <button
        aria-label={label}
        className={cn(
          tableIconBaseClass,
          active && 'text-muted disabled:opacity-50',
          !active &&
            tone === 'default' &&
            'hover:bg-accent/[0.08] hover:text-accent',
          !active && tone === 'primary' && 'text-accent hover:bg-accent/[0.08]',
          !active &&
            tone === 'danger' &&
            'text-[#ff4d4f] hover:bg-danger-soft hover:text-danger',
          className,
        )}
        disabled={disabled}
        title={tooltip}
        type="button"
        {...props}
      >
        <span
          aria-hidden="true"
          className="inline-flex items-center justify-center"
        >
          {icon}
        </span>
      </button>
    </span>
  );
}

/** 表格行 30×30 图标操作链接。 */
export function TableIconLink({
  label,
  hint,
  icon,
  tone = 'default',
  className,
  ...props
}: Omit<ComponentProps<typeof Link>, 'children'> & {
  label: string;
  hint?: string;
  icon: ReactNode;
  tone?: 'default' | 'primary';
}) {
  const tooltip = hint ?? label;
  return (
    <Link
      aria-label={label}
      className={cn(
        tableIconBaseClass,
        tone === 'primary'
          ? 'text-accent hover:bg-accent/[0.08]'
          : 'hover:bg-accent/[0.08] hover:text-accent',
        className,
      )}
      title={tooltip}
      {...props}
    >
      <span
        aria-hidden="true"
        className="inline-flex items-center justify-center"
      >
        {icon}
      </span>
    </Link>
  );
}
