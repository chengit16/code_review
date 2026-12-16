'use client';

import type { FindingSeverity } from '@ocr/shared';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { parseProblemDetails } from '@/lib/api';
import { agentReviewDetailQuery } from '../api/queries';
import { ShadowComparisonPanel } from './shadow-comparison-panel';

const SEVERITY_VARIANT: Record<FindingSeverity, BadgeProps['variant']> = {
  CRITICAL: 'destructive',
  HIGH: 'destructive',
  MEDIUM: 'warning',
  LOW: 'secondary',
  INFO: 'outline',
};

export interface ReviewDetailSheetProps {
  runId: string | null;
  onOpenChange: (open: boolean) => void;
}

/** 评审详情与结构化 Findings 侧边抽屉。 */
export function ReviewDetailSheet({
  onOpenChange,
  runId,
}: ReviewDetailSheetProps) {
  const query = useQuery({
    ...agentReviewDetailQuery(runId ?? ''),
    enabled: runId !== null,
  });

  const legacyJobNumber =
    query.data?.legacyJobId !== null &&
    query.data?.legacyJobId !== undefined &&
    /^\d+$/.test(query.data.legacyJobId)
      ? Number(query.data.legacyJobId)
      : null;

  return (
    <Sheet onOpenChange={onOpenChange} open={runId !== null}>
      <SheetContent
        className={
          legacyJobNumber === null
            ? 'overflow-y-auto'
            : 'max-w-4xl overflow-y-auto'
        }
      >
        <SheetHeader>
          <SheetTitle>Mastra 评审详情</SheetTitle>
          <SheetDescription>
            {query.data === undefined
              ? '加载任务与结构化 Findings'
              : `${query.data.repositoryPath} · ${query.data.commitSha.slice(0, 10)}`}
          </SheetDescription>
        </SheetHeader>

        {query.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-20 w-full" />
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
              <Badge>{query.data.status}</Badge>
              <Badge variant="outline">{query.data.mode}</Badge>
              {query.data.modelUsed ? (
                <Badge variant="secondary">{query.data.modelUsed}</Badge>
              ) : null}
              {query.data.durationMs !== null ? (
                <Badge variant="outline">{query.data.durationMs} ms</Badge>
              ) : null}
              {query.data.legacyJobId ? (
                <Badge variant="outline">
                  Shadow 对照: {query.data.legacyJobId}
                </Badge>
              ) : null}
              {query.data.mode === 'PRIMARY' ||
              query.data.publicationStatus !== 'SKIPPED' ? (
                <Badge
                  variant={
                    query.data.publicationStatus === 'PUBLISHED'
                      ? 'success'
                      : query.data.publicationStatus === 'FAILED'
                        ? 'destructive'
                        : 'secondary'
                  }
                >
                  回写: {query.data.publicationStatus}
                </Badge>
              ) : null}
            </div>

            {query.data.publicationMessage &&
            query.data.publicationStatus !== 'SKIPPED' ? (
              <p className="rounded-lg border border-border bg-bg p-2 text-xs text-muted">
                回写说明：{query.data.publicationMessage}
              </p>
            ) : null}

            {query.data.summary ? (
              <p className="rounded-lg border border-border bg-bg p-3 text-sm leading-relaxed">
                {query.data.summary}
              </p>
            ) : null}

            {query.data.errorMessage ? (
              <p
                className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-sm text-danger"
                role="alert"
              >
                {query.data.errorMessage}
              </p>
            ) : null}

            <Separator />

            {legacyJobNumber === null ? (
              <section className="space-y-3">
                <h4 className="text-sm font-semibold">
                  结构化 Findings（{query.data.findings.length}）
                </h4>

                {query.data.findings.length === 0 ? (
                  <p className="text-sm text-muted">本次评审未产出问题项。</p>
                ) : (
                  <div className="space-y-3">
                    {query.data.findings.map((finding) => (
                      <article
                        className="space-y-2 rounded-lg border border-border bg-bg p-3"
                        key={finding.id}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={SEVERITY_VARIANT[finding.severity]}>
                            {finding.severity}
                          </Badge>
                          <Badge variant="outline">{finding.category}</Badge>
                          <span className="font-mono text-xs text-muted">
                            {finding.filePath}
                            {finding.lineStart === null
                              ? ''
                              : `:${finding.lineStart}`}
                          </span>
                        </div>
                        <h5 className="text-sm font-medium">{finding.title}</h5>
                        <p className="text-xs leading-relaxed text-muted">
                          {finding.description}
                        </p>
                        {finding.suggestion ? (
                          <p className="rounded bg-secondary/70 p-2 text-xs text-foreground">
                            修复建议：{finding.suggestion}
                          </p>
                        ) : null}
                      </article>
                    ))}
                  </div>
                )}
              </section>
            ) : (
              <Tabs defaultValue="findings">
                <TabsList>
                  <TabsTrigger value="findings">
                    Mastra Findings（{query.data.findings.length}）
                  </TabsTrigger>
                  <TabsTrigger value="shadow">
                    Shadow 双栏对比（#{legacyJobNumber}）
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="findings">
                  {query.data.findings.length === 0 ? (
                    <p className="text-sm text-muted">本次评审未产出问题项。</p>
                  ) : (
                    <div className="space-y-3">
                      {query.data.findings.map((finding) => (
                        <article
                          className="space-y-2 rounded-lg border border-border bg-bg p-3"
                          key={finding.id}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={SEVERITY_VARIANT[finding.severity]}>
                              {finding.severity}
                            </Badge>
                            <Badge variant="outline">{finding.category}</Badge>
                            <span className="font-mono text-xs text-muted">
                              {finding.filePath}
                              {finding.lineStart === null
                                ? ''
                                : `:${finding.lineStart}`}
                            </span>
                          </div>
                          <h5 className="text-sm font-medium">
                            {finding.title}
                          </h5>
                          <p className="text-xs leading-relaxed text-muted">
                            {finding.description}
                          </p>
                          {finding.suggestion ? (
                            <p className="rounded bg-secondary/70 p-2 text-xs text-foreground">
                              修复建议：{finding.suggestion}
                            </p>
                          ) : null}
                        </article>
                      ))}
                    </div>
                  )}
                </TabsContent>
                <TabsContent value="shadow">
                  <ShadowComparisonPanel
                    legacyJobId={legacyJobNumber}
                    run={query.data}
                  />
                </TabsContent>
              </Tabs>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
