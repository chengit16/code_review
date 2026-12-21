import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export const buttonVariants = cva(
  cn(
    'inline-flex items-center justify-center gap-2 whitespace-nowrap',
    'rounded-lg border text-sm font-semibold transition',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    'disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-60',
  ),
  {
    variants: {
      variant: {
        default:
          'border-transparent bg-primary text-primary-foreground hover:opacity-90 disabled:border-[#d9d9d9] disabled:bg-[#f5f5f5] disabled:text-black/35 disabled:opacity-100',
        primary:
          'border-transparent bg-accent text-accent-foreground hover:opacity-90 disabled:border-[#d9d9d9] disabled:bg-[#f5f5f5] disabled:text-black/35 disabled:opacity-100',
        secondary:
          'border-[#d9d9d9] bg-surface text-foreground hover:bg-border/50 disabled:bg-[#f5f5f5] disabled:text-black/35 disabled:opacity-100',
        outline:
          'border-[#d9d9d9] bg-surface text-foreground hover:border-accent hover:text-accent disabled:bg-[#f5f5f5] disabled:text-black/35 disabled:opacity-100',
        ghost:
          'border-transparent bg-transparent text-foreground hover:bg-surface',
        destructive:
          'border-transparent bg-destructive text-destructive-foreground hover:opacity-90',
        link: 'border-transparent bg-transparent text-accent underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4 py-2',
        md: 'px-4 py-2',
        sm: 'h-8 px-3 py-1.5 text-xs',
        lg: 'h-10 px-6',
        icon: 'size-9 p-0',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

/** 无业务语义的按钮原语（兼容 shadcn/ui 变体与 Slot 组合）。 */
export function Button({
  asChild = false,
  className,
  size,
  type = 'button',
  variant,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      className={cn(buttonVariants({ variant, size }), className)}
      {...(asChild ? {} : { type })}
      {...props}
    />
  );
}
