'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { createCommandId, legacyApiClient } from '@/lib/legacy-api';
import {
  createApiJobsJobIdAgentComparisonsPost,
  detailApiJobsJobIdAgentComparisonsComparisonIdGet,
  historyApiJobsJobIdAgentComparisonsGet,
  updatePilotApiJobsJobIdAgentComparisonsPilotPut,
} from '@/lib/legacy-api-client';

/** /jobs/:id Tab 2 双评审对比面板：历史版本选择、幂等重跑、项目试点开关与双侧发现对照。 */
export function JobAgentComparisonPanel({
  jobId,
  sourceAttempt,
  canOperate,
  canManagePilot,
  onViewResult,
}: {
  jobId: number;
  sourceAttempt: number;
  canOperate: boolean;
  canManagePilot: boolean;
  onViewResult: () => void;
}) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [configMode, setConfigMode] = useState<'current' | 'original'>(
    'current',
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const historyQuery = useQuery({
    queryKey: ['review-jobs', 'agent-comparison-history', String(jobId)],
    queryFn: async () => {
      const { data, error } = await historyApiJobsJobIdAgentComparisonsGet({
        client: legacyApiClient,
        path: { job_id: jobId },
      });
      if (error !== undefined || data === undefined) return null;
      return data as unknown as Record<string, unknown>;
    },
    retry: false,
  });

  const historyItems = Array.isArray(historyQuery.data?.items)
    ? (historyQuery.data.items as Array<Record<string, unknown>>)
    : Array.isArray(historyQuery.data?.comparisons)
      ? (historyQuery.data.comparisons as Array<Record<string, unknown>>)
      : [];

  const activeComparisonId =
    selectedId ??
    (historyItems[0]?.id != null ? Number(historyItems[0].id) : null);

  const detailQuery = useQuery({
    queryKey: [
      'review-jobs',
      'agent-comparison-detail',
      String(jobId),
      String(activeComparisonId ?? ''),
    ],
    enabled: activeComparisonId !== null,
    queryFn: async () => {
      const { data, error } =
        await detailApiJobsJobIdAgentComparisonsComparisonIdGet({
          client: legacyApiClient,
          path: {
            job_id: jobId,
            comparison_id: activeComparisonId ?? 0,
          },
        });
      if (error !== undefined || data === undefined) return null;
      return data as unknown as Record<string, unknown>;
    },
    refetchInterval: (state) => {
      const st = String(
        (state.state.data as Record<string, unknown> | undefined)?.status ?? '',
      ).toLowerCase();
      return st === 'queued' || st === 'running' ? 4_000 : false;
    },
    retry: false,
  });

  const createComparison = useMutation({
    mutationFn: async () => {
      const { data, error } = await createApiJobsJobIdAgentComparisonsPost({
        client: legacyApiClient,
        path: { job_id: jobId },
        body: {
          config_mode: configMode,
          previous_id: activeComparisonId,
          request_key: createCommandId(),
          source_attempt: sourceAttempt,
        },
      });
      if (error !== undefined) throw error;
      return data as unknown as Record<string, unknown>;
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({
        queryKey: ['review-jobs', 'agent-comparison-history', String(jobId)],
      });
      if (created?.id != null) {
        setSelectedId(Number(created.id));
      }
      setNotice('已触发自建 Agent 双评审对比任务');
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : '发起双评审对比失败');
    },
  });

  const togglePilot = useMutation({
    mutationFn: async (enabled: boolean) => {
      const { data, error } =
        await updatePilotApiJobsJobIdAgentComparisonsPilotPut({
          client: legacyApiClient,
          path: { job_id: jobId },
          body: { enabled },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['review-jobs', 'agent-comparison-history', String(jobId)],
      });
      setNotice('已更新该项目 Agent 试点开关');
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : '更新试点状态失败');
    },
  });

  const pilotObj =
    historyQuery.data?.pilot && typeof historyQuery.data.pilot === 'object'
      ? (historyQuery.data.pilot as Record<string, unknown>)
      : null;
  const pilotEnabled = Boolean(
    pilotObj?.enabled ?? historyQuery.data?.pilot_enabled,
  );
  const pilotManageable =
    pilotObj?.manageable !== undefined
      ? Boolean(pilotObj.manageable)
      : canManagePilot;
  const detail = detailQuery.data;
  const ocrSide = (detail?.ocr ?? null) as Record<string, unknown> | null;
  const agentSide = (detail?.agent ?? null) as Record<string, unknown> | null;
  const ocrFindings = Array.isArray(ocrSide?.findings)
    ? (ocrSide.findings as Array<Record<string, unknown>>)
    : [];
  const agentFindings = Array.isArray(agentSide?.findings)
    ? (agentSide.findings as Array<Record<string, unknown>>)
    : [];

  return (
    <div className="space-y-4" id="job-agent-comparison">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-sm">自建 Agent 双评审对比</CardTitle>
            {historyItems.length > 0 ? (
              <select
                aria-label="对比版本历史"
                className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                onChange={(e) => setSelectedId(Number(e.target.value))}
                value={String(activeComparisonId ?? '')}
              >
                {historyItems.map((item) => (
                  <option key={String(item.id)} value={String(item.id)}>
                    对比 #{String(item.id)} · {String(item.status ?? '—')}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pilotManageable ? (
              <Button
                disabled={togglePilot.isPending}
                onClick={() => togglePilot.mutate(!pilotEnabled)}
                size="sm"
                variant="outline"
              >
                {pilotEnabled ? '关闭项目试点' : '开启项目试点'}
              </Button>
            ) : null}
            {canOperate ? (
              <>
                <select
                  aria-label="运行配置模式"
                  className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                  onChange={(e) =>
                    setConfigMode(
                      e.target.value === 'original' ? 'original' : 'current',
                    )
                  }
                  value={configMode}
                >
                  <option value="current">使用当前最新方案</option>
                  <option value="original">复现原对比配置</option>
                </select>
                <Button
                  disabled={createComparison.isPending}
                  onClick={() => {
                    setNotice(null);
                    setErrorMsg(null);
                    createComparison.mutate();
                  }}
                  size="sm"
                >
                  <Play className="mr-1 size-3.5" />
                  {createComparison.isPending ? '提交中…' : '运行双评审对比'}
                </Button>
              </>
            ) : null}
            <Button asChild size="sm" variant="ghost">
              <Link href="/agent">自建 Agent 中心</Link>
            </Button>
            <Button onClick={onViewResult} size="sm" variant="ghost">
              主结论
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-3 text-xs">
          {notice ? (
            <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-success">
              {notice}
            </div>
          ) : null}
          {errorMsg ? (
            <div
              className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-danger"
              role="alert"
            >
              {errorMsg}
            </div>
          ) : null}

          {historyQuery.isPending || detailQuery.isPending ? (
            <Skeleton className="h-32 w-full" />
          ) : !detail ? (
            <p className="py-6 text-center text-muted">
              当前任务尚无双评审对比记录，点击右上角「运行双评审对比」发起。
            </p>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/20 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">
                    状态：{String(detail.status ?? '—')}
                  </Badge>
                  <span>基线 OCR 发现：{ocrFindings.length} 条</span>
                  <span>自建 Agent 发现：{agentFindings.length} 条</span>
                </div>
                <Button
                  onClick={() => void detailQuery.refetch()}
                  size="sm"
                  variant="ghost"
                >
                  <RefreshCw className="mr-1 size-3" />
                  刷新
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div className="space-y-2 rounded-lg border border-border p-3">
                  <div className="font-semibold text-foreground">
                    基线 OCR 评审（{ocrFindings.length}）
                  </div>
                  {ocrFindings.length === 0 ? (
                    <p className="text-muted">无发现</p>
                  ) : (
                    ocrFindings.map((f) => (
                      <div
                        className="rounded border border-border bg-surface p-2"
                        key={String(
                          f.id ??
                            `${String(f.path ?? '')}-${String(f.title ?? '')}`,
                        )}
                      >
                        <div className="font-mono text-[11px] text-muted">
                          {String(f.path ?? '')}
                        </div>
                        <div className="font-medium text-foreground">
                          {String(f.title ?? f.summary ?? f.content ?? '—')}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2 rounded-lg border border-border p-3">
                  <div className="font-semibold text-foreground">
                    自建 Agent 评审（{agentFindings.length}）
                  </div>
                  {agentFindings.length === 0 ? (
                    <p className="text-muted">无发现</p>
                  ) : (
                    agentFindings.map((f) => (
                      <div
                        className="rounded border border-border bg-surface p-2"
                        key={String(
                          f.id ??
                            `${String(f.path ?? '')}-${String(f.title ?? '')}`,
                        )}
                      >
                        <div className="font-mono text-[11px] text-muted">
                          {String(f.path ?? '')}
                        </div>
                        <div className="font-medium text-foreground">
                          {String(f.title ?? f.summary ?? f.content ?? '—')}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
