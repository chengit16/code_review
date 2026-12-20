'use client';

import * as TabsPrimitive from '@radix-ui/react-tabs';
import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@/lib/utils';

export const Tabs = TabsPrimitive.Root;

/** 选项卡导航栏原语。 */
export function TabsList({
  className,
  variant = 'default',
  ...props
}: ComponentPropsWithoutRef<typeof TabsPrimitive.List> & {
  variant?: 'default' | 'underline';
}) {
  return (
    <TabsPrimitive.List
      className={cn(
        variant === 'underline'
          ? 'flex flex-wrap items-center gap-x-6 border-b border-border text-muted'
          : 'inline-flex h-9 items-center justify-center rounded-lg border border-border bg-secondary p-1 text-muted',
        className,
      )}
      {...props}
    />
  );
}

/** 单个选项卡触发按钮原语。 */
export function TabsTrigger({
  className,
  variant = 'default',
  ...props
}: ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger> & {
  variant?: 'default' | 'underline';
}) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'inline-flex items-center justify-center whitespace-nowrap',
        'text-sm font-medium transition-all',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        'disabled:pointer-events-none disabled:opacity-50',
        variant === 'underline'
          ? '-mb-px border-b-2 border-transparent px-0.5 py-3 hover:text-accent data-[state=active]:border-accent data-[state=active]:text-accent'
          : 'rounded-md px-3 py-1 data-[state=active]:bg-surface data-[state=active]:text-foreground',
        className,
      )}
      {...props}
    />
  );
}

/** 选项卡内容面板原语。 */
export function TabsContent({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      className={cn(
        'mt-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
      {...props}
    />
  );
}
