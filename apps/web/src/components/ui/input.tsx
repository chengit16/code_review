import type { ComponentPropsWithRef } from 'react';
import { cn } from '@/lib/utils';

export type InputProps = ComponentPropsWithRef<'input'>;

/** 无业务语义的输入框原语。 */
export function Input({ className, type = 'text', ...props }: InputProps) {
  return (
    <input
      className={cn(
        'w-full rounded-lg border border-[#d9d9d9] bg-surface px-3 py-2 text-sm text-foreground outline-none transition placeholder:text-placeholder hover:border-[#4096ff] focus:border-accent disabled:cursor-not-allowed disabled:bg-[#f5f5f5] disabled:text-black/35 aria-invalid:border-danger',
        className,
      )}
      type={type}
      {...props}
    />
  );
}
