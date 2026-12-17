'use client';

import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { FindingDescription } from '@/components/shared/finding-description';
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

const SEVERITY_CN: Record<string, string> = {
  critical: '严重',
  high: '高危',
  medium: '中危',
  low: '低危',
  unclassified: '未分级',
};

const FEEDBACK_CN: Record<string, string> = {
  helpful: '已采纳',
  false_positive: '误报',
  ignored: '暂不处理',
  fixed: '已修复',
};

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

/** 评审发现详情与处置抽屉：使用结构化 FindingDescription、必填误报理由校验与任务/问题双向跳转。 */
export function ReviewFindingDetailSheet({
  findingId,
  onOpenChange,
}: ReviewFindingDetailSheetProps) {
  const [reason, setReason] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const query = useQuery({
    ...reviewFindingDetailQuery(findingId ?? ''),
    enabled: findingId !== null,
  });
  const submit = useSubmitFindingFeedback();
  const clear = useClearFindingFeedback();

  const detail = query.data;
  const detailRec = detail as Record<string, unknown> | undefined;
  const issueId =
    typeof detailRec?.issue_id === 'number' && detailRec.issue_id > 0
      ? detailRec.issue_id
      : null;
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
    const trimmed = reason.trim();
    if (verdict === 'false_positive' && trimmed.length < 2) {
      setValidationError('标记为误报时必须填写至少 2 个字符的原因');
      return;
    }
    setValidationError(null);
    submit.mutate(
      {
        jobId: detail.job_id,
        findingId: detail.finding_id,
        body: {
          verdict,
          source_attempt: detail.source_attempt ?? 1,
          revision: detail.revision ?? 0,
          ...(trimmed.length > 0 ? { reason: trimmed } : {}),
        },
      },
      { onSuccess: () => setReason('') },
    );
  }

  return (
    <Sheet onOpenChange={onOpenChange} open={findingId !== null}>
      <SheetContent className="max-w-2xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>评审发现详情与处置</SheetTitle>
          <SheetDescription>
            {detail === undefined
              ? '加载主身份详情'
              : `${detail.repository_name ?? `任务 #${detail.job_id}`} · ${detail.path}`}
          </SheetDescription>
        </SheetHeader>

        {query.isPending ? (
          <div className="mt-4 space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : query.isError || detail === undefined ? (
          <div className="mt-4 space-y-3 rounded-lg border border-danger/40 p-4">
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
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={severityVariant(detail.severity)}>
                  {SEVERITY_CN[(detail.severity ?? '').toLowerCase()] ??
                    detail.severity ??
                    '未分级'}
                </Badge>
                <Badge
                  variant={
                    detail.handling === 'handled' ? 'success' : 'warning'
                  }
                >
                  {detail.handling === 'handled' ? '已处理' : '待处理'}
                </Badge>
                {detail.feedback ? (
                  <Badge variant="secondary">
                    当前反馈：
                    {FEEDBACK_CN[detail.feedback] ?? detail.feedback}
                  </Badge>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Link
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                  href={`/jobs/${detail.job_id}#job-result`}
                >
                  查看任务 #{detail.job_id}
                  <ExternalLink className="size-3" />
                </Link>
                {issueId ? (
                  <Link
                    className="inline-flex items-center gap-1 text-accent hover:underline"
                    href={`/issues?issue=${issueId}`}
                  >
                    关联问题 #{issueId}
                    <ExternalLink className="size-3" />
                  </Link>
                ) : null}
              </div>
            </div>

            <div className="font-mono text-xs text-muted">
              {detail.path}
              {detail.start_line ? `:${detail.start_line}` : ''}
              <span className="ml-2 text-[11px]">{detail.finding_id}</span>
            </div>

            <div className="rounded-lg border border-border bg-bg p-3.5">
              <FindingDescription
                content={detail.content ?? detail.summary ?? '无正文描述'}
              />
            </div>

            <Separator />

            <section className="space-y-3">
              <label
                className="block text-xs font-medium text-foreground"
                htmlFor="finding-reason"
              >
                处置说明（标记误报时必填，至少 2 个字符）
              </label>
              <Input
                id="finding-reason"
                onChange={(event) => {
                  setReason(event.target.value);
                  if (validationError) setValidationError(null);
                }}
                placeholder="补充误报原因或修复确认说明"
                value={reason}
              />

              {validationError ? (
                <p className="text-xs text-danger" role="alert">
                  {validationError}
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={!canMutate || submit.isPending}
                  onClick={() => handleVerdict('helpful')}
                  size="sm"
                >
                  已采纳
                </Button>
                <Button
                  disabled={!canMutate || submit.isPending}
                  onClick={() => handleVerdict('false_positive')}
                  size="sm"
                  variant="destructive"
                >
                  标记误报
                </Button>
                <Button
                  disabled={!canMutate || submit.isPending}
                  onClick={() => handleVerdict('ignored')}
                  size="sm"
                  variant="outline"
                >
                  暂不处理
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
