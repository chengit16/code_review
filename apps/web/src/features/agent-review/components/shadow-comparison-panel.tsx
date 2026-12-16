'use client';

import type { FindingSeverity } from '@ocr/shared';
import { useQuery } from '@tanstack/react-query';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { parseProblemDetails } from '@/lib/api';
import type { AgentReviewDetailResponseDto } from '@/lib/api-client';
import { legacyJobDetailQuery } from '../api/queries';

const SEVERITY_VARIANT: Record<FindingSeverity, BadgeProps['variant']> = {
  CRITICAL: 'destructive',
  HIGH: 'destructive',
  MEDIUM: 'warning',
  LOW: 'secondary',
  INFO: 'outline',
};

function mapLegacySeverity(raw?: string | null): BadgeProps['variant'] {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'CRITICAL' || upper === 'HIGH' || upper === 'ERROR') {
    return 'destructive';
  }
  if (upper === 'MEDIUM' || upper === 'WARNING') return 'warning';
  if (upper === 'LOW') return 'secondary';
  return 'outline';
}

export interface ShadowComparisonPanelProps {
  run: AgentReviewDetailResponseDto;
  legacyJobId: number;
}

/** Mastra v2 与存量 Python 任务双栏对照面板（经 legacy-api-client 强类型拉取）。 */
export function ShadowComparisonPanel({
  legacyJobId,
  run,
}: ShadowComparisonPanelProps) {
  const legacyQuery = useQuery(legacyJobDetailQuery(legacyJobId));
  const legacyFindings = legacyQuery.data?.effective_document?.findings ?? [];

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="space-y-3 rounded-lg border border-border bg-bg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">Mastra v2（Shadow）</h4>
          <Badge>{run.status}</Badge>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          {run.modelUsed ? (
            <Badge variant="secondary">{run.modelUsed}</Badge>
          ) : null}
          <Badge variant="outline">Findings: {run.findings.length}</Badge>
          {run.durationMs !== null ? (
            <Badge variant="outline">{run.durationMs} ms</Badge>
          ) : null}
        </div>
        {run.findings.length === 0 ? (
          <p className="text-xs text-muted">Mastra 未产出问题项。</p>
        ) : (
          <div className="space-y-2">
            {run.findings.map((finding) => (
              <article
                className="space-y-1 rounded border border-border bg-surface p-2.5"
                key={finding.id}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={SEVERITY_VARIANT[finding.severity]}>
                    {finding.severity}
                  </Badge>
                  <span className="font-mono text-xs text-muted">
                    {finding.filePath}
                    {finding.lineStart === null ? '' : `:${finding.lineStart}`}
                  </span>
                </div>
                <p className="text-xs font-medium text-foreground">
                  {finding.title}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-lg border border-border bg-bg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">
            存量 Python 任务 #{legacyJobId}
          </h4>
          {legacyQuery.data?.effective_status ? (
            <Badge variant="secondary">
              {legacyQuery.data.effective_status}
            </Badge>
          ) : null}
        </div>

        {legacyQuery.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : legacyQuery.isError ? (
          <div className="space-y-2 rounded border border-danger/40 p-3">
            <p className="text-xs text-danger" role="alert">
              无法读取存量任务（需存量 FastAPI 运行且具备管理会话）：
              {parseProblemDetails(legacyQuery.error).message}
            </p>
            <Button
              onClick={() => legacyQuery.refetch()}
              size="sm"
              variant="secondary"
            >
              重试
            </Button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2 text-xs">
              {legacyQuery.data.gate_decision ? (
                <Badge variant="outline">
                  门禁: {legacyQuery.data.gate_decision}
                </Badge>
              ) : null}
              <Badge variant="outline">Findings: {legacyFindings.length}</Badge>
            </div>
            {legacyFindings.length === 0 ? (
              <p className="text-xs text-muted">存量有效结论暂无问题项。</p>
            ) : (
              <div className="space-y-2">
                {legacyFindings.map((item) => (
                  <article
                    className="space-y-1 rounded border border-border bg-surface p-2.5"
                    key={item.finding_id}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={mapLegacySeverity(item.severity)}>
                        {item.severity ?? 'INFO'}
                      </Badge>
                      <span className="font-mono text-xs text-muted">
                        {item.path}
                        {item.start_line === null ||
                        item.start_line === undefined
                          ? ''
                          : `:${item.start_line}`}
                      </span>
                    </div>
                    <p className="line-clamp-3 text-xs text-foreground">
                      {item.content}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
