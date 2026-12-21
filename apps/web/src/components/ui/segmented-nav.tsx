'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface SegmentedNavItem {
  value: string;
  label: string;
  count?: number | null;
}

/** 分段状态导航原语（对齐 8781 的紧凑浅灰槽 + 白色悬浮激活态）。 */
export function SegmentedNav({
  items,
  value,
  onChange,
  ariaLabel,
  size = 'default',
  trailing,
  className,
}: {
  items: readonly SegmentedNavItem[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  size?: 'default' | 'sm';
  trailing?: ReactNode;
  className?: string;
}) {
  return (
    <fieldset
      aria-label={ariaLabel}
      className={cn(
        'inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-card-border bg-[#f2f4f7] p-[3px]',
        className,
      )}
    >
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            aria-pressed={active}
            className={cn(
              'inline-flex items-center justify-center whitespace-nowrap rounded-[6px] text-[13px] transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              size === 'sm' ? 'h-7 px-2.5' : 'h-[30px] px-[11px]',
              active
                ? 'bg-surface font-semibold text-accent shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                : 'font-medium text-muted hover:bg-surface/55 hover:text-foreground',
            )}
            key={item.value}
            onClick={() => onChange(item.value)}
            type="button"
          >
            <span>{item.label}</span>
            {item.count !== undefined ? (
              <span
                className={cn(
                  'ml-[5px] text-xs tabular-nums',
                  active ? 'text-accent opacity-90' : 'opacity-70',
                )}
              >
                {item.count === null ? '—' : item.count}
              </span>
            ) : null}
          </button>
        );
      })}
      {trailing}
    </fieldset>
  );
}
