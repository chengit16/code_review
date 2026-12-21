import type {
  HTMLAttributes,
  TableHTMLAttributes,
  TdHTMLAttributes,
  ThHTMLAttributes,
} from 'react';
import { cn } from '@/lib/utils';

/** 响应式表格容器原语。 */
export function Table({
  className,
  ...props
}: TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="relative w-full overflow-x-auto">
      <table
        className={cn('w-full caption-bottom text-sm', className)}
        {...props}
      />
    </div>
  );
}

/** 表头区域。 */
export function TableHeader({
  className,
  ...props
}: HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead
      className={cn('[&_tr]:border-b border-border', className)}
      {...props}
    />
  );
}

/** 表体区域。 */
export function TableBody({
  className,
  ...props
}: HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tbody className={cn('[&_tr:last-child]:border-0', className)} {...props} />
  );
}

/** 表格行原语。 */
export function TableRow({
  className,
  ...props
}: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      className={cn(
        'border-b border-border transition-colors',
        'hover:bg-surface-subtle data-[state=selected]:bg-accent-soft/70',
        className,
      )}
      {...props}
    />
  );
}

/** 表头单元格原语。 */
export function TableHead({
  className,
  ...props
}: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        'h-10 bg-[#fafafa] px-3 text-left align-middle',
        'text-[13px] font-semibold text-foreground/85',
        className,
      )}
      {...props}
    />
  );
}

/** 表格数据单元格原语。 */
export function TableCell({
  className,
  ...props
}: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td className={cn('px-3 py-2.5 align-middle', className)} {...props} />
  );
}

/** 窄屏列表中，将列标题显示在对应值旁。 */
export function StackedTableCell({
  children,
  label,
  className,
  ...props
}: TdHTMLAttributes<HTMLTableCellElement> & { label?: string }) {
  return (
    <TableCell
      className={cn(
        'block px-2 py-2 md:table-cell md:px-3 md:py-2.5',
        className,
      )}
      {...props}
    >
      <div
        className={cn(
          label && 'grid grid-cols-[76px_minmax(0,1fr)] gap-2 md:block',
        )}
      >
        {label ? (
          <span className="text-xs text-muted md:hidden">{label}</span>
        ) : null}
        <div className="min-w-0">{children}</div>
      </div>
    </TableCell>
  );
}
