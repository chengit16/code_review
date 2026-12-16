import type { InputHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export type InputProps = InputHTMLAttributes<HTMLInputElement>;

/** 无业务语义的输入框原语。 */
export function Input({ className, type = 'text', ...props }: InputProps) {
  return (
    <input
      className={cn(
        'w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-foreground outline-none transition placeholder:text-muted focus:border-accent disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-danger',
        className,
      )}
      type={type}
      {...props}
    />
  );
}
