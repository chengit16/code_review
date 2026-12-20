'use client';

import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';

export const FEEDBACK_SERIES = [
  { key: 'helpful', label: '已采纳', barClass: 'bg-[#216f55]' },
  { key: 'false_positive', label: '误报', barClass: 'bg-[#d11227]' },
  { key: 'ignored', label: '暂不处理', barClass: 'bg-[#687587]' },
  { key: 'unmarked', label: '未评价', barClass: 'bg-accent' },
] as const;

type SeriesKey = (typeof FEEDBACK_SERIES)[number]['key'];
type FeedbackCounts = Record<SeriesKey | 'total', number>;
type TrendRow = FeedbackCounts & { day: string };
type TrendBucket = FeedbackCounts & { start: string; end: string };

function groupByPeriod(rows: TrendRow[], days: number): TrendBucket[] {
  const result: TrendBucket[] = [];
  const size = days === 90 ? 7 : 1;
  for (let index = 0; index < rows.length; index += size) {
    const group = rows.slice(index, index + size);
    const first = group[0];
    const last = group.at(-1);
    if (!first || !last) continue;
    const counts = {
      helpful: 0,
      false_positive: 0,
      ignored: 0,
      unmarked: 0,
      total: 0,
    };
    for (const row of group) {
      for (const { key } of FEEDBACK_SERIES) counts[key] += row[key];
      counts.total += row.total;
    }
    result.push({ ...counts, start: first.day, end: last.day });
  }
  return result;
}

function periodLabel(bucket: TrendBucket) {
  return bucket.start === bucket.end
    ? bucket.start
    : `${bucket.start} 至 ${bucket.end}`;
}

export function FeedbackTrend({
  days,
  rows,
}: {
  days: number;
  rows: TrendRow[];
}) {
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState<{
    bucket: TrendBucket;
    top: number;
    left: number;
  } | null>(null);
  const tableId = useId();
  const tooltipId = useId();
  const buckets = groupByPeriod(rows, days);
  const peak = Math.max(
    1,
    ...buckets.flatMap((row) => FEEDBACK_SERIES.map(({ key }) => row[key])),
  );
  const step = Math.max(1, Math.ceil(peak / 4));

  useEffect(() => {
    if (!active) return;
    const close = () => setActive(null);
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', close, { capture: true });
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', close, { capture: true });
      window.removeEventListener('resize', close);
    };
  }, [active]);

  function showBucket(bucket: TrendBucket, element: HTMLButtonElement) {
    const box = element.getBoundingClientRect();
    setActive({
      bucket,
      top: box.top > 200 ? box.top - 190 : box.bottom + 6,
      left: Math.max(
        8,
        Math.min(box.left + box.width / 2 - 112, window.innerWidth - 232),
      ),
    });
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted">
          {days === 90 ? '每 7 天' : '每日'} · UTC
        </span>
        <Button
          aria-controls={tableId}
          aria-expanded={expanded}
          className="text-accent"
          onClick={() => setExpanded((value) => !value)}
          size="sm"
          variant="ghost"
        >
          {expanded ? '收起反馈数据' : '查看反馈数据'}
        </Button>
      </div>
      <div className="flex flex-wrap gap-4 text-xs">
        {FEEDBACK_SERIES.map(({ key, label, barClass }) => (
          <span className="flex items-center gap-1.5" key={key}>
            <span className={cn('size-2.5 rounded-sm', barClass)} />
            {label}
          </span>
        ))}
      </div>
      {buckets.length === 0 ? (
        <p className="text-sm text-muted">本期暂无有效发现样本</p>
      ) : (
        <section
          aria-label="反馈趋势图，可横向滚动"
          aria-describedby={`${tooltipId}-axis`}
          className="overflow-x-auto"
        >
          <span className="sr-only" id={`${tooltipId}-axis`}>
            反馈数量，纵轴 0 至 {step * 4} 条
          </span>
          <div
            className="grid h-40 grid-cols-[34px_1fr] pb-5 text-[10px] text-muted"
            style={{ minWidth: `${buckets.length * 32 + 34}px` }}
          >
            <div aria-hidden="true" className="relative mr-2 text-right">
              {[4, 3, 2, 1, 0].map((tick) => (
                <span
                  className="absolute right-0 -translate-y-1/2"
                  key={tick}
                  style={{ top: `${(4 - tick) * 25}%` }}
                >
                  {tick * step}
                </span>
              ))}
            </div>
            <div className="relative flex min-w-0">
              {[0, 1, 2, 3, 4].map((tick) => (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 border-t border-border"
                  key={tick}
                  style={{ top: `${tick * 25}%` }}
                />
              ))}
              {buckets.map((bucket, index) => {
                const label = periodLabel(bucket);
                const showLabel =
                  buckets.length <= 7 ||
                  index === 0 ||
                  index === buckets.length - 1 ||
                  (index % Math.ceil(buckets.length / 5) === 0 &&
                    index < buckets.length - 2);
                return (
                  <button
                    aria-describedby={
                      active?.bucket.start === bucket.start
                        ? tooltipId
                        : undefined
                    }
                    aria-label={`查看 ${label} 反馈数据`}
                    className="relative flex min-w-8 flex-1 items-end justify-center gap-px hover:bg-secondary/45"
                    key={bucket.start}
                    onBlur={() => setActive(null)}
                    onClick={(event) => showBucket(bucket, event.currentTarget)}
                    onFocus={(event) => showBucket(bucket, event.currentTarget)}
                    onPointerEnter={(event) =>
                      showBucket(bucket, event.currentTarget)
                    }
                    onPointerLeave={() => setActive(null)}
                    type="button"
                  >
                    {FEEDBACK_SERIES.map(({ key, barClass }) => (
                      <span
                        aria-hidden="true"
                        className={cn('w-[6px] rounded-t-sm', barClass)}
                        key={key}
                        style={{
                          height: `${(bucket[key] / (step * 4)) * 100}%`,
                        }}
                      />
                    ))}
                    {showLabel ? (
                      <span
                        aria-hidden="true"
                        className="absolute top-full pt-1"
                      >
                        {bucket.start.slice(5)}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}
      {active
        ? createPortal(
            <div
              className={cn(
                'pointer-events-none fixed z-40 w-56 space-y-1 rounded-lg border px-3 py-2',
                'border-border bg-surface text-xs text-foreground shadow-lg',
              )}
              id={tooltipId}
              role="tooltip"
              style={{ left: active.left, top: active.top }}
            >
              <p className="font-semibold">
                {periodLabel(active.bucket)}（UTC）
              </p>
              <dl>
                {FEEDBACK_SERIES.map(({ key, label }) => (
                  <div className="flex justify-between" key={key}>
                    <dt>{label}</dt>
                    <dd>
                      {active.bucket[key]} 条（
                      {active.bucket.total
                        ? `${((active.bucket[key] / active.bucket.total) * 100).toFixed(1)}%`
                        : '—'}
                      ）
                    </dd>
                  </div>
                ))}
                <div className="flex justify-between border-t border-border pt-1">
                  <dt>总发现</dt>
                  <dd>{active.bucket.total} 条</dd>
                </div>
              </dl>
            </div>,
            document.body,
          )
        : null}
      <div hidden={!expanded} id={tableId}>
        <Table aria-label="反馈价值数据（UTC）">
          <TableHeader>
            <TableRow>
              <TableHead>
                {days === 90 ? '起止日期（UTC）' : '日期（UTC）'}
              </TableHead>
              {FEEDBACK_SERIES.map(({ key, label }) => (
                <TableHead className="text-right" key={key}>
                  {label}
                </TableHead>
              ))}
              <TableHead className="text-right">总发现</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {buckets.map((bucket) => (
              <TableRow key={bucket.start}>
                <TableCell className="whitespace-nowrap font-mono text-xs">
                  {periodLabel(bucket)}
                </TableCell>
                {FEEDBACK_SERIES.map(({ key }) => (
                  <TableCell className="text-right" key={key}>
                    {bucket[key]}
                  </TableCell>
                ))}
                <TableCell className="text-right font-medium">
                  {bucket.total}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
