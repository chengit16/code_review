'use client';

import { useQuery } from '@tanstack/react-query';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { parseProblemDetails } from '@/lib/api';
import { reviewJobDetailQuery } from '../api/queries';

function severityVariant(raw?: string | null): BadgeProps['variant'] {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'CRITICAL' || upper === 'HIGH' || upper === 'ERROR') {
    return 'destructive';
  }
  if (upper === 'MEDIUM' || upper === 'WARNING') return 'warning';
  if (upper === 'LOW') return 'secondary';
  return 'outline';
}

export interface ReviewJobDetailSheetProps {
  jobId: number | null;
  onOpenChange: (open: boolean) => void;
}

/** 存量评审任务详情抽屉：展示门禁、失败诊断与有效结论 Findings。 */
export function ReviewJobDetailSheet({
  jobId,
  onOpenChange,
}: ReviewJobDetailSheetProps) {
  const query = useQuery({
    ...reviewJobDetailQuery(jobId ?? 0),
    enabled: jobId !== null,
  });

  const findings = query.data?.effective_document?.findings ?? [];

  return (
    <Sheet onOpenChange={onOpenChange} open={jobId !== null}>
      <SheetContent className="max-w-2xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>
            评审任务详情 {jobId === null ? '' : `#${jobId}`}
          </SheetTitle>
          <SheetDescription>
            {query.data?.effective_status ?? '加载任务执行与有效结论'}
          </SheetDescription>
        </SheetHeader>

        {query.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : query.isError ? (
          <div className="space-y-3 rounded-lg border border-danger/40 p-4">
            <p className="text-sm text-danger" role="alert">
              {parseProblemDetails(query.error).message}
            </p>
            <Button
              onClick={() => query.refetch()}
              size="sm"
              variant="secondary"
            >
              重试
            </Button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap gap-2">
              {query.data.list_status ? (
                <Badge>{query.data.list_status}</Badge>
              ) : null}
              {query.data.gate_decision ? (
                <Badge variant="outline">
                  门禁: {query.data.gate_decision}
                </Badge>
              ) : null}
              {query.data.gate_sync_status ? (
                <Badge variant="secondary">
                  同步: {query.data.gate_sync_status}
                </Badge>
              ) : null}
              <Badge variant="outline">Findings: {findings.length}</Badge>
            </div>

            {query.data.failure_summary ? (
              <p
                className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-xs text-danger"
                role="alert"
              >
                {query.data.failure_summary}
              </p>
            ) : null}

            <Separator />

            <section className="space-y-3">
              <h4 className="text-sm font-semibold">
                有效结论 Findings（{findings.length}）
              </h4>
              {findings.length === 0 ? (
                <p className="text-sm text-muted">当前任务无有效问题项。</p>
              ) : (
                <div className="space-y-2.5">
                  {findings.map((item) => (
                    <article
                      className="space-y-1.5 rounded-lg border border-border bg-bg p-3"
                      key={item.finding_id}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={severityVariant(item.severity)}>
                          {item.severity ?? 'INFO'}
                        </Badge>
                        {item.category ? (
                          <Badge variant="outline">{item.category}</Badge>
                        ) : null}
                        <span className="font-mono text-xs text-muted">
                          {item.path}
                          {item.start_line === null ||
                          item.start_line === undefined
                            ? ''
                            : `:${item.start_line}`}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-foreground">
                        {item.content}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
