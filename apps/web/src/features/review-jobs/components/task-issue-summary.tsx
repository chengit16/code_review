import { Badge } from '@/components/ui/badge';
import type { LegacyJobItem } from '../schema';

const SEVERITY: Record<string, string> = {
  critical: '严重',
  high: '高危',
  medium: '中危',
  low: '低危',
  info: '提示',
};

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
  const detail = marked
    ? `已采纳 ${helpful} · 误报 ${false_positive} · 暂不处理 ${ignored}`
    : null;
  if (unmarked === 0) {
    return {
      detail,
      label: `反馈完成 ${marked}/${findingCount}`,
      variant: 'success',
    } as const;
  }
  if (marked === 0) {
    return {
      detail,
      label: `待反馈 · 剩 ${unmarked} 条`,
      variant: 'warning',
    } as const;
  }
  return {
    detail,
    label: `反馈中 ${marked}/${findingCount} · 剩 ${unmarked} 条`,
    variant: 'default',
  } as const;
}

/** 按当前有效发现展示覆盖结论和逐条反馈进度。 */
export function TaskIssueSummary({ job }: { job: LegacyJobItem }) {
  const summary = job.issue_summary;
  if (!summary) return <span>状态待核实</span>;
  const status = job.effective_status ?? job.status;
  if (!summary.available) {
    if (job.status === 'queued') return <span>待评审</span>;
    if (job.status === 'running') return <span>评审中</span>;
    return (
      <span>
        {status === 'complete' || status === 'partial'
          ? '状态待核实'
          : '未形成有效结论'}
      </span>
    );
  }
  const count = summary.finding_count;
  if (!isCount(count)) return <span>状态待核实</span>;
  if (count === 0) {
    if (status === 'partial') return <span>暂无发现 · 覆盖不完整</span>;
    if (summary.coverage_limited) return <span>选中范围内暂无发现</span>;
    if (
      status === 'complete' &&
      summary.no_findings &&
      summary.coverage_complete
    ) {
      return <span>本次未发现问题</span>;
    }
    return <span>暂无发现 · 覆盖待核实</span>;
  }
  const severity = summary.highest_severity;
  const progress = feedbackProgress(job.feedback_summary, count);
  return (
    <div className="space-y-1">
      <div>
        {count} 条发现
        {severity ? ` · 最高${SEVERITY[severity] ?? severity}` : ''}
      </div>
      {progress ? (
        <div>
          <Badge
            aria-label={`反馈进度：${progress.label}`}
            title="已采纳、误报和暂不处理均计为已反馈"
            variant={progress.variant}
          >
            {progress.label}
          </Badge>
          {progress.detail ? (
            <p className="mt-1 text-xs text-muted">{progress.detail}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
