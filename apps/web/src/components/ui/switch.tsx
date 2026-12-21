'use client';

import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export interface SwitchProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  size?: 'default' | 'sm';
}

/** 无业务语义的开关原语（对齐 8781 风格，支持键盘与无障碍状态）。 */
export function Switch({
  checked,
  onCheckedChange,
  size = 'default',
  disabled,
  className,
  ...props
}: SwitchProps) {
  return (
    <button
      aria-checked={checked}
      className={cn(
        'relative inline-flex shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent',
        'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
        'disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-[18px] w-8' : 'h-[22px] w-10',
        checked ? 'bg-accent' : 'bg-[#bfbfbf]',
        className,
      )}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      role="switch"
      type="button"
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none block rounded-full bg-white shadow-xs transition-transform',
          size === 'sm' ? 'size-3.5' : 'size-[18px]',
          checked
            ? size === 'sm'
              ? 'translate-x-3.5'
              : 'translate-x-[18px]'
            : 'translate-x-0',
        )}
      />
    </button>
  );
}
