import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { LegacyJobItem } from '../schema';

const SEVERITY: Record<string, string> = {
  critical: '严重',
  high: '高危',
  medium: '中危',
  low: '低危',
  info: '提示',
};

function severityBadgeClass(severity: string): string {
  switch (severity) {
    case 'critical':
      return 'border-danger-border bg-danger-soft text-danger';
    case 'high':
      return 'border-[#ffbb96] bg-[#fff2e8] text-[#d4380d]';
    case 'medium':
      return 'border-warning-border bg-warning-soft text-warning';
    default:
      return 'border-border bg-secondary text-muted';
  }
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function feedbackProgress(
  feedback: LegacyJobItem['feedback_summary'],
  findingCount: number,
) {
  if (!feedback?.available || feedback.total !== findingCount) return null;
  const { helpful, false_positive, ignored, unmarked } = feedback;
  if (
    !isCount(helpful) ||
    !isCount(false_positive) ||
    !isCount(ignored) ||
    !isCount(unmarked)
  ) {
    return null;
  }
  const marked = helpful + false_positive + ignored;
  if (marked + unmarked !== findingCount) return null;
  const fullDetail = marked
    ? `已采纳 ${helpful} · 误报 ${false_positive} · 暂不处理 ${ignored}`
    : null;
  const compactParts = [
    helpful > 0 ? `已采纳 ${helpful}` : null,
    false_positive > 0 ? `误报 ${false_positive}` : null,
    ignored > 0 ? `暂不处理 ${ignored}` : null,
  ].filter(Boolean);
  const compactDetail =
    compactParts.length > 0 ? compactParts.join(' · ') : null;

  if (unmarked === 0) {
    return {
      compactDetail,
      fullDetail,
      label: `反馈完成 ${marked}/${findingCount}`,
      variant: 'success',
    } as const;
  }
  if (marked === 0) {
    return {
      compactDetail,
      fullDetail,
      label: `待反馈 ${unmarked}`,
      variant: 'warning',
    } as const;
  }
  return {
    compactDetail,
    fullDetail,
    label: `反馈中 ${marked}/${findingCount}`,
    variant: 'default',
  } as const;
}

/** 按当前有效发现展示覆盖结论和逐条反馈进度（对齐 8781 双行紧凑布局）。 */
export function TaskIssueSummary({ job }: { job: LegacyJobItem }) {
  const summary = job.issue_summary;
  if (!summary)
    return <span className="text-[13px] text-subtle">状态待核实</span>;
  const status = job.effective_status ?? job.status;
  if (!summary.available) {
    if (job.status === 'queued') {
      return <span className="text-[13px] text-subtle">待评审</span>;
    }
    if (job.status === 'running') {
      return <span className="text-[13px] text-subtle">评审中</span>;
    }
    return (
      <span className="text-[13px] text-subtle">
        {status === 'complete' || status === 'partial'
          ? '状态待核实'
          : '未形成有效结论'}
      </span>
    );
  }
  const count = summary.finding_count;
  if (!isCount(count)) {
    return <span className="text-[13px] text-subtle">状态待核实</span>;
  }
  if (count === 0) {
    if (status === 'partial') {
      return (
        <span className="text-[13px] text-subtle">暂无发现 · 覆盖不完整</span>
      );
    }
    if (summary.coverage_limited) {
      return (
        <span className="text-[13px] text-subtle">选中范围内暂无发现</span>
      );
    }
    if (
      status === 'complete' &&
      summary.no_findings &&
      summary.coverage_complete
    ) {
      return <span className="text-[13px] text-subtle">本次未发现问题</span>;
    }
    return (
      <span className="text-[13px] text-subtle">暂无发现 · 覆盖待核实</span>
    );
  }
  const severity = summary.highest_severity;
  const progress = feedbackProgress(job.feedback_summary, count);
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-nowrap items-center gap-1.5">
        <strong className="shrink-0 text-[13px] font-semibold text-foreground tabular-nums">
          {count} 条发现
        </strong>
        {severity ? (
          <span
            className={cn(
              'inline-flex shrink-0 items-center rounded border px-[5px] text-[11px] leading-[18px] font-semibold',
              severityBadgeClass(severity),
            )}
          >
            最高{SEVERITY[severity] ?? severity}
          </span>
        ) : null}
      </div>
      {progress ? (
        <div className="flex min-w-0 flex-nowrap items-center gap-[7px]">
          <Badge
            aria-label={`反馈进度：${progress.label}`}
            className="shrink-0 px-1.5 py-0 text-[11.5px] leading-[19px]"
            title="已采纳、误报和暂不处理均计为已反馈"
            variant={progress.variant}
          >
            {progress.label}
          </Badge>
          {progress.compactDetail ? (
            <span
              className="min-w-0 truncate text-xs text-subtle"
              title={progress.fullDetail ?? progress.compactDetail}
            >
              {progress.compactDetail}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
