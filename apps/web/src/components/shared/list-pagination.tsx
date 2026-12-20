'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type ListPaginationProps = {
  compact?: boolean;
  disabled: boolean;
  label: string;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  page: number;
  pageSize: number;
  pageSizeOptions?: number[];
  total?: number;
};

export function ListPagination({
  compact = false,
  disabled,
  label,
  onPage,
  onPageSize,
  page,
  pageSize,
  pageSizeOptions = [25, 50, 100],
  total,
}: ListPaginationProps) {
  const totalPages = Math.max(1, Math.ceil((total ?? 0) / pageSize));
  const pageSizes = [...new Set([...pageSizeOptions, pageSize])].sort(
    (a, b) => a - b,
  );
  return (
    <nav
      aria-label={label}
      className={cn(
        'flex flex-wrap items-center gap-3 pt-3 text-xs text-muted',
        compact ? 'justify-end' : 'justify-between border-t border-border',
      )}
    >
      <span aria-live="polite">
        {total === undefined
          ? '总量待确认'
          : compact
            ? `共 ${total} 条`
            : `共 ${total} 条 · 第 ${Math.min(page, totalPages)} / ${totalPages} 页`}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <label
          className={cn('flex items-center gap-1.5', compact && 'order-last')}
        >
          {compact ? null : '每页'}
          <select
            aria-label="每页条数"
            className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
            disabled={disabled}
            onChange={(event) => onPageSize(Number(event.target.value))}
            value={String(pageSize)}
          >
            {pageSizes.map((size) => (
              <option key={size} value={String(size)}>
                {size} {compact ? '条/页' : '条'}
              </option>
            ))}
          </select>
        </label>
        <Button
          aria-label="上一页"
          disabled={disabled || page <= 1}
          onClick={() => onPage(page - 1)}
          size={compact ? 'icon' : 'sm'}
          variant={compact ? 'ghost' : 'outline'}
        >
          {compact ? <ChevronLeft className="size-4" /> : '上一页'}
        </Button>
        {compact ? (
          <span
            aria-current="page"
            className="grid size-8 place-items-center rounded-md border border-accent text-accent"
          >
            {Math.min(page, totalPages)}
          </span>
        ) : null}
        <Button
          aria-label="下一页"
          disabled={disabled || page >= totalPages}
          onClick={() => onPage(page + 1)}
          size={compact ? 'icon' : 'sm'}
          variant={compact ? 'ghost' : 'outline'}
        >
          {compact ? <ChevronRight className="size-4" /> : '下一页'}
        </Button>
      </div>
      {!compact || totalPages > 5 ? (
        <PageJump
          disabled={disabled || totalPages <= 1}
          key={`${page}-${totalPages}`}
          onPage={onPage}
          page={page}
          totalPages={totalPages}
        />
      ) : null}
    </nav>
  );
}

function PageJump({
  disabled,
  page,
  totalPages,
  onPage,
}: {
  disabled: boolean;
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
}) {
  const id = useId();
  const [target, setTarget] = useState(String(Math.min(page, totalPages)));
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const next = Number(target);
        if (
          !disabled &&
          Number.isInteger(next) &&
          next >= 1 &&
          next <= totalPages
        )
          onPage(next);
      }}
    >
      <label className="flex items-center gap-1.5" htmlFor={id}>
        跳至
        <Input
          aria-label="跳转页码"
          className="h-8 w-16 text-xs"
          disabled={disabled}
          id={id}
          max={totalPages}
          min={1}
          onChange={(event) => setTarget(event.target.value)}
          required
          type="number"
          value={target}
        />
        页
      </label>
      <Button disabled={disabled} size="sm" type="submit" variant="outline">
        跳转
      </Button>
    </form>
  );
}
