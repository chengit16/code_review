import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export const badgeVariants = cva(
  cn(
    'inline-flex items-center rounded-md border px-2 py-0.5',
    'text-xs font-medium transition-colors',
  ),
  {
    variants: {
      variant: {
        default: 'border-transparent bg-accent-soft text-accent-text',
        secondary: 'border-transparent bg-[#f5f6f8] text-muted',
        outline: 'border-border text-foreground',
        destructive: 'border-transparent bg-danger-soft text-danger',
        success: 'border-transparent bg-success-soft text-success',
        warning: 'border-transparent bg-warning-soft text-warning',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

/** 无业务语义的状态徽章原语。 */
export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
