import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/** 骨架屏加载占位原语。 */
export function Skeleton({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('animate-pulse rounded-md bg-secondary', className)}
      {...props}
    />
  );
}
