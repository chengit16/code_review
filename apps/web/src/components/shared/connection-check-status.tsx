'use client';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export interface ConnectionCheckRecord {
  status?: string | null;
  config_current?: boolean | number | null;
  finished_at?: string | null;
  created_at?: string | null;
  error?: string | null;
}

function formatCheckTime(raw: string | null | undefined): string {
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** 统一连接测试状态显示（对齐 8781 ConnectionCheckStatus 的 hideTime 与 dotUntested）。 */
export function ConnectionCheckStatus({
  check,
  hideTime = false,
  dotUntested = false,
  className,
}: {
  check?: ConnectionCheckRecord | null;
  hideTime?: boolean;
  dotUntested?: boolean;
  className?: string;
}) {
  if (!check?.status) {
    if (dotUntested) {
      return (
        <span
          className={cn(
            'inline-flex items-center gap-1.5 text-[13px] text-subtle',
            className,
          )}
        >
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full bg-[#9ca3af]"
          />
          <span>尚未测试</span>
        </span>
      );
    }
    return (
      <span className={cn('text-xs text-subtle', className)}>尚未测试</span>
    );
  }

  const status = check.status;
  const configCurrent =
    check.config_current === undefined || check.config_current === null
      ? true
      : Boolean(check.config_current);
  const timeText = formatCheckTime(check.finished_at ?? check.created_at);
  const configNote = configCurrent
    ? '当前连接配置'
    : '上次测试通过，但配置已变更，需重新测试';
  const tooltip = [configNote, timeText].filter(Boolean).join(' · ');

  const isPassed = status === 'passed' || status === 'ok';
  const isStalePassed = isPassed && !configCurrent;
  const isFailed = status === 'failed' || status === 'error';
  const isPending =
    status === 'running' || status === 'queued' || status === 'pending';

  const label = isStalePassed
    ? '旧配置已通过'
    : isPassed
      ? '已通过'
      : isFailed
        ? '连接失败'
        : isPending
          ? '测试中'
          : status;

  const variant = isStalePassed
    ? 'warning'
    : isPassed
      ? 'success'
      : isFailed
        ? 'destructive'
        : isPending
          ? 'default'
          : 'secondary';

  return (
    <div className={cn('min-w-0 space-y-1', className)}>
      <div className="flex flex-wrap items-center gap-1.5" title={tooltip}>
        <Badge variant={variant}>{label}</Badge>
        {!hideTime && timeText ? (
          <span className="text-xs text-subtle tabular-nums">{timeText}</span>
        ) : null}
      </div>
      {check.error ? (
        <p className="line-clamp-2 text-xs text-danger" title={check.error}>
          {check.error}
        </p>
      ) : null}
    </div>
  );
}
