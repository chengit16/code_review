'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import {
  useClearFindingFeedback,
  useSubmitFindingFeedback,
} from '../api/mutations';
import { reviewFindingDetailQuery } from '../api/queries';

function severityVariant(raw?: string | null): BadgeProps['variant'] {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'CRITICAL' || upper === 'HIGH') return 'destructive';
  if (upper === 'MEDIUM') return 'warning';
  if (upper === 'LOW') return 'secondary';
  return 'outline';
}

export interface ReviewFindingDetailSheetProps {
  findingId: string | null;
  onOpenChange: (open: boolean) => void;
}

/** Finding 详情与处置抽屉：支持有帮助 / 误报 / 忽略与撤销反馈。 */
export function ReviewFindingDetailSheet({
  findingId,
  onOpenChange,
}: ReviewFindingDetailSheetProps) {
  const [reason, setReason] = useState('');
  const query = useQuery({
    ...reviewFindingDetailQuery(findingId ?? ''),
    enabled: findingId !== null,
  });
  const submit = useSubmitFindingFeedback();
  const clear = useClearFindingFeedback();

  const detail = query.data;
  const canMutate =
    detail !== undefined &&
    detail.source_attempt != null &&
    detail.revision != null;

  function handleVerdict(verdict: 'helpful' | 'false_positive' | 'ignored') {
    if (
      detail === undefined ||
      detail.source_attempt === undefined ||
      detail.revision === undefined
    ) {
      return;
    }
    submit.mutate(
      {
        jobId: detail.job_id,
        findingId: detail.finding_id,
        body: {
          verdict,
          source_attempt: detail.source_attempt ?? 1,
          revision: detail.revision ?? 0,
          ...(reason.trim().length > 0 ? { reason: reason.trim() } : {}),
        },
      },
      { onSuccess: () => setReason('') },
    );
  }

  return (
    <Sheet onOpenChange={onOpenChange} open={findingId !== null}>
      <SheetContent className="max-w-2xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Finding 详情与处置</SheetTitle>
          <SheetDescription>
            {detail === undefined
              ? '加载主身份详情'
              : `${detail.repository_name ?? `Job #${detail.job_id}`} · ${detail.path}`}
          </SheetDescription>
        </SheetHeader>

        {query.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : query.isError || detail === undefined ? (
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
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={severityVariant(detail.severity)}>
                {detail.severity ?? 'INFO'}
              </Badge>
              <Badge
                variant={detail.handling === 'handled' ? 'success' : 'warning'}
              >
                {detail.handling === 'handled' ? '已处置' : '待处置'}
              </Badge>
              {detail.feedback ? (
                <Badge variant="secondary">当前反馈: {detail.feedback}</Badge>
              ) : null}
              <span className="font-mono text-xs text-muted">
                {detail.path}
                {detail.start_line ? `:${detail.start_line}` : ''}
              </span>
            </div>

            <div className="rounded-lg border border-border bg-bg p-4 text-sm leading-relaxed whitespace-pre-wrap">
              {detail.content ?? detail.summary ?? '无正文描述'}
            </div>

            <Separator />

            <section className="space-y-3">
              <label
                className="block text-xs font-medium text-muted"
                htmlFor="finding-reason"
              >
                处置说明（可选）
              </label>
              <Input
                id="finding-reason"
                onChange={(event) => setReason(event.target.value)}
                placeholder="补充误报原因或修复确认说明"
                value={reason}
              />

              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={!canMutate || submit.isPending}
                  onClick={() => handleVerdict('helpful')}
                  size="sm"
                >
                  有帮助
                </Button>
                <Button
                  disabled={!canMutate || submit.isPending}
                  onClick={() => handleVerdict('false_positive')}
                  size="sm"
                  variant="secondary"
                >
                  标记误报
                </Button>
                <Button
                  disabled={!canMutate || submit.isPending}
                  onClick={() => handleVerdict('ignored')}
                  size="sm"
                  variant="outline"
                >
                  忽略
                </Button>
                {detail.handling === 'handled' && canMutate ? (
                  <Button
                    disabled={clear.isPending}
                    onClick={() => {
                      if (
                        detail.source_attempt === undefined ||
                        detail.revision === undefined
                      ) {
                        return;
                      }
                      clear.mutate({
                        jobId: detail.job_id,
                        findingId: detail.finding_id,
                        sourceAttempt: detail.source_attempt ?? 1,
                        revision: detail.revision ?? 0,
                      });
                    }}
                    size="sm"
                    variant="ghost"
                  >
                    撤销反馈
                  </Button>
                ) : null}
              </div>

              {submit.isError ? (
                <p className="text-xs text-danger" role="alert">
                  {parseProblemDetails(submit.error).message}
                </p>
              ) : null}
              {clear.isError ? (
                <p className="text-xs text-danger" role="alert">
                  {parseProblemDetails(clear.error).message}
                </p>
              ) : null}
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
