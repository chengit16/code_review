'use client';

import { MoreHorizontal } from 'lucide-react';
import { type ReactNode, useId, useRef } from 'react';
import { Button } from '@/components/ui/button';

export function RowActionsMenu({
  children,
  label,
  visibleLabel,
}: {
  children: (close: () => void) => ReactNode;
  label: string;
  visibleLabel?: string;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);

  return (
    <>
      <Button
        aria-label={label}
        onClick={(event) => {
          const { right, bottom } = event.currentTarget.getBoundingClientRect();
          requestAnimationFrame(() => {
            const content = panel.current;
            if (!content?.matches(':popover-open')) return;
            content.style.left = `${Math.max(8, right - content.offsetWidth)}px`;
            content.style.top = `${Math.max(8, Math.min(bottom + 4, window.innerHeight - content.offsetHeight - 8))}px`;
          });
        }}
        popoverTarget={id}
        size={visibleLabel ? 'sm' : 'icon'}
        type="button"
        variant="ghost"
      >
        {visibleLabel ?? <MoreHorizontal className="size-4" />}
      </Button>
      <div
        className="fixed inset-auto m-0 hidden min-w-28 gap-1 rounded-md border border-border bg-surface p-1 text-foreground shadow-lg [&:popover-open]:grid"
        id={id}
        popover="auto"
        ref={panel}
      >
        {children(() => panel.current?.hidePopover())}
      </div>
    </>
  );
}
