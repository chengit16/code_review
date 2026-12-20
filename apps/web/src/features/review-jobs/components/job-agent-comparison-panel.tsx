'use client';

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { Eye, Info, Play, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { FindingDescription } from '@/components/shared/finding-description';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { parseProblemDetails } from '@/lib/api';
import { createCommandId, legacyApiClient } from '@/lib/legacy-api';
import {
  createApiJobsJobIdAgentComparisonsPost,
  detailApiJobsJobIdAgentComparisonsComparisonIdGet,
  historyApiJobsJobIdAgentComparisonsGet,
  updatePilotApiJobsJobIdAgentComparisonsPilotPut,
} from '@/lib/legacy-api-client';

const STATUS_LABELS: Record<string, string> = {
  complete: '已完成',
  completed: '已完成',
  queued: '排队中',
  running: '运行中',
  failed: '失败',
};

/** /jobs/:id Tab 2 双评审对比工作区：历史版本切换、SHA 范围、按文件对照、未匹配筛选、证据/能力抽屉与二次确认弹窗。 */
export function JobAgentComparisonPanel({
  jobId,
  canOperate,
  canManagePilot,
  onViewResult,
}: {
  jobId: number;
  canOperate: boolean;
  canManagePilot: boolean;
  onViewResult: () => void;
}) {
  const queryClient = useQueryClient();
  const params = useSearchParams();
  const selectedIdParam = params.get('agent_comparison');
  const selectedId =
    selectedIdParam && /^\d+$/.test(selectedIdParam)
      ? Number(selectedIdParam)
      : null;
  const [configMode, setConfigMode] = useState<'current' | 'original'>(
    'current',
  );
  const [filterMode, setFilterMode] = useState<'all' | 'unmatched'>('all');
  const [selectedFinding, setSelectedFinding] = useState<{
    side: 'ocr' | 'agent';
    finding: Record<string, unknown>;
  } | null>(null);
  const [capabilityOpen, setCapabilityOpen] = useState(false);
  const [confirmRunOpen, setConfirmRunOpen] = useState(false);
  const [confirmPilotOpen, setConfirmPilotOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  function selectComparison(id: number | null) {
    const url = new URL(window.location.href);
    if (id === null) url.searchParams.delete('agent_comparison');
    else url.searchParams.set('agent_comparison', String(id));
    window.history.pushState(null, '', url);
  }

  const historyQuery = useInfiniteQuery({
    queryKey: ['review-jobs', 'agent-comparison-history', String(jobId)],
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await historyApiJobsJobIdAgentComparisonsGet({
        client: legacyApiClient,
        path: { job_id: jobId },
        ...(pageParam === null ? {} : { query: { before_id: pageParam } }),
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('没有收到对比记录');
      }
      return data;
    },
    getNextPageParam: (page) => page.next_before_id,
    retry: false,
  });

  const history = historyQuery.data?.pages[0];
  const historyItems = Array.from(
    new Map(
      historyQuery.data?.pages.flatMap((page) =>
        (page.items ?? []).map((entry) => [entry.id, entry] as const),
      ),
    ).values(),
  );

  const activeComparisonId = selectedId ?? historyItems[0]?.id ?? null;
  const pilotEnabled = history?.pilot?.enabled ?? false;
  const pilotManageable = canManagePilot && history?.pilot?.manageable;
  const canRun =
    canOperate &&
    pilotEnabled &&
    history?.current_source_attempt != null &&
    !history.unavailable_reason;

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
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('没有收到对比详情');
      }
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
      if (!canRun || history?.current_source_attempt == null) {
        throw new Error('当前初审无法运行 Agent');
      }
      const { data, error } = await createApiJobsJobIdAgentComparisonsPost({
        client: legacyApiClient,
        path: { job_id: jobId },
        body: {
          config_mode: configMode,
          expected_scheme_id: history.current_scheme_id,
          previous_id: history.previous_id,
          request_key: createCommandId(),
          source_attempt: history.current_source_attempt,
          ...(configMode === 'original'
            ? { original_run_id: activeComparisonId }
            : {}),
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
        selectComparison(Number(created.id));
      }
      setNotice('已触发自建 Agent 双评审对比任务');
    },
    onError: (err) => {
      setErrorMsg(parseProblemDetails(err).message);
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
      setErrorMsg(parseProblemDetails(err).message);
    },
  });

  const detail = detailQuery.data;
  const ocrSide = (detail?.ocr ?? null) as Record<string, unknown> | null;
  const agentSide = (detail?.agent ?? null) as Record<string, unknown> | null;
  const ocrFindings = useMemo(
    () =>
      Array.isArray(ocrSide?.findings)
        ? (ocrSide.findings as Array<Record<string, unknown>>)
        : [],
    [ocrSide?.findings],
  );
  const agentFindings = useMemo(
    () =>
      Array.isArray(agentSide?.findings)
        ? (agentSide.findings as Array<Record<string, unknown>>)
        : [],
    [agentSide?.findings],
  );

  const visibleOcrFindings = useMemo(() => {
    if (filterMode === 'all') return ocrFindings;
    const agentPaths = new Set(
      agentFindings.map((f) => String(f.path ?? f.file ?? '')),
    );
    return ocrFindings.filter(
      (f) =>
        f.matched === false || !agentPaths.has(String(f.path ?? f.file ?? '')),
    );
  }, [agentFindings, filterMode, ocrFindings]);

  const fileGroups = useMemo(() => {
    const paths = new Set<string>();
    for (const f of visibleOcrFindings) {
      paths.add(String(f.path ?? f.file ?? '未指定文件'));
    }
    for (const f of agentFindings) {
      paths.add(String(f.path ?? f.file ?? '未指定文件'));
    }
    return Array.from(paths).map((path) => ({
      path,
      ocr: visibleOcrFindings.filter(
        (f) => String(f.path ?? f.file ?? '未指定文件') === path,
      ),
      agent: agentFindings.filter(
        (f) => String(f.path ?? f.file ?? '未指定文件') === path,
      ),
    }));
  }, [agentFindings, visibleOcrFindings]);

  const baseSha = typeof detail?.base_sha === 'string' ? detail.base_sha : '';
  const headSha = typeof detail?.head_sha === 'string' ? detail.head_sha : '';
  const statusStr = String(detail?.status ?? '');

  return (
    <div className="space-y-4" id="job-agent-comparison">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-xl">双评审对比</CardTitle>
            {activeComparisonId !== null ? (
              <select
                aria-label="比较版本"
                className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                onChange={(e) => {
                  setConfigMode('current');
                  selectComparison(Number(e.target.value));
                }}
                value={String(activeComparisonId ?? '')}
              >
                {historyItems.some(
                  ({ id }) => id === activeComparisonId,
                ) ? null : (
                  <option value={String(activeComparisonId)}>
                    Agent #{activeComparisonId}
                  </option>
                )}
                {historyItems.map((item) => {
                  const st = String(item.status ?? '');
                  return (
                    <option key={String(item.id)} value={String(item.id)}>
                      Agent #{item.id} · {STATUS_LABELS[st] ?? st}
                    </option>
                  );
                })}
              </select>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {historyQuery.hasNextPage ? (
              <Button
                disabled={historyQuery.isFetchingNextPage}
                onClick={() => void historyQuery.fetchNextPage()}
                size="sm"
                variant="outline"
              >
                加载更早版本
              </Button>
            ) : null}
            {selectedId !== null &&
            historyItems[0] &&
            selectedId !== historyItems[0].id ? (
              <Button
                onClick={() => {
                  setConfigMode('current');
                  selectComparison(null);
                }}
                size="sm"
                variant="outline"
              >
                回到最新比较
              </Button>
            ) : null}
            {pilotManageable ? (
              <Button
                disabled={togglePilot.isPending}
                onClick={() => setConfirmPilotOpen(true)}
                size="lg"
                variant={pilotEnabled ? 'outline' : 'primary'}
              >
                {pilotEnabled ? '关闭仓库试点' : '启用仓库试点'}
              </Button>
            ) : null}
            {canOperate && pilotEnabled ? (
              <>
                {activeComparisonId !== null ? (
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
                ) : null}
                <Button
                  disabled={!canRun || createComparison.isPending}
                  onClick={() => setConfirmRunOpen(true)}
                  size="sm"
                >
                  <Play className="mr-1 size-3.5" />
                  {createComparison.isPending
                    ? '提交中…'
                    : history?.previous_id == null
                      ? '运行 Agent'
                      : '重跑 Agent'}
                </Button>
              </>
            ) : null}
            {activeComparisonId !== null ? (
              <Button asChild size="sm" variant="ghost">
                <Link href="/agent">自建 Agent 中心</Link>
              </Button>
            ) : null}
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

          {historyQuery.isPending ||
          (activeComparisonId !== null && detailQuery.isPending) ? (
            <Skeleton className="h-32 w-full" />
          ) : historyQuery.isError || detailQuery.isError ? (
            <div
              className="flex flex-wrap items-center gap-3 text-danger"
              role="alert"
            >
              {
                parseProblemDetails(historyQuery.error ?? detailQuery.error)
                  .message
              }
              <Button
                onClick={() =>
                  void (historyQuery.isError
                    ? historyQuery.refetch()
                    : detailQuery.refetch())
                }
                size="sm"
                variant="outline"
              >
                重试读取
              </Button>
            </div>
          ) : activeComparisonId === null ? (
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
              <Badge variant="secondary">仅 OCR</Badge>
              <span>
                {history?.unavailable_reason ?? '当前初审尚未运行 Agent'}
              </span>
              <Button
                className="p-0 text-sm"
                onClick={onViewResult}
                variant="link"
              >
                查看 OCR 初审发现
              </Button>
            </div>
          ) : detail ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/20 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">
                    状态：{STATUS_LABELS[statusStr] ?? statusStr}
                  </Badge>
                  {baseSha || headSha ? (
                    <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-muted">
                      {baseSha ? baseSha.slice(0, 8) : '—'} →{' '}
                      {headSha ? headSha.slice(0, 8) : '—'}
                    </code>
                  ) : null}
                  <span>基线 OCR 发现：{ocrFindings.length} 条</span>
                  <span>自建 Agent 发现：{agentFindings.length} 条</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <fieldset
                    aria-label="对比发现过滤"
                    className="inline-flex rounded-md border border-border bg-surface p-0.5"
                  >
                    <Button
                      onClick={() => setFilterMode('all')}
                      size="sm"
                      type="button"
                      variant={filterMode === 'all' ? 'default' : 'ghost'}
                    >
                      全部
                    </Button>
                    <Button
                      onClick={() => setFilterMode('unmatched')}
                      size="sm"
                      type="button"
                      variant={filterMode === 'unmatched' ? 'default' : 'ghost'}
                    >
                      Agent 未匹配
                    </Button>
                  </fieldset>
                  <Button
                    onClick={() => setCapabilityOpen(true)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <Info className="mr-1 size-3" />
                    运行与能力依据
                  </Button>
                  <Button
                    onClick={() => void detailQuery.refetch()}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    <RefreshCw className="mr-1 size-3" />
                    刷新
                  </Button>
                </div>
              </div>

              {fileGroups.length === 0 ? (
                <p className="py-6 text-center text-muted">
                  当前筛选条件下无双侧发现差异。
                </p>
              ) : (
                <div className="space-y-3">
                  {fileGroups.map((group) => (
                    <div
                      className="space-y-2 rounded-lg border border-border p-3"
                      key={group.path}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-1.5">
                        <code className="break-all font-mono text-xs font-semibold text-foreground">
                          {group.path}
                        </code>
                        <span className="text-[11px] text-muted">
                          OCR {group.ocr.length} · Agent {group.agent.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                        <div className="space-y-2">
                          <div className="text-[11px] font-semibold text-muted">
                            基线 OCR 评审（{group.ocr.length}）
                          </div>
                          {group.ocr.length === 0 ? (
                            <p className="text-muted">该文件无发现</p>
                          ) : (
                            group.ocr.map((f) => {
                              const body = String(
                                f.content ?? f.summary ?? f.title ?? '—',
                              );
                              return (
                                <button
                                  className="w-full space-y-1 rounded border border-border bg-surface p-2.5 text-left transition hover:border-accent/50"
                                  key={String(
                                    f.id ??
                                      `${group.path}-ocr-${String(f.line ?? '')}-${body.slice(0, 24)}`,
                                  )}
                                  onClick={() =>
                                    setSelectedFinding({
                                      side: 'ocr',
                                      finding: f,
                                    })
                                  }
                                  type="button"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <Badge variant="outline">
                                      {String(f.severity ?? 'medium')}
                                    </Badge>
                                    <span className="inline-flex items-center gap-1 text-[11px] text-accent">
                                      <Eye className="size-3" />
                                      查看证据
                                    </span>
                                  </div>
                                  <div className="line-clamp-3 font-medium text-foreground">
                                    {String(
                                      f.title ?? f.summary ?? f.content ?? '—',
                                    )}
                                  </div>
                                </button>
                              );
                            })
                          )}
                        </div>

                        <div className="space-y-2">
                          <div className="text-[11px] font-semibold text-muted">
                            自建 Agent 评审（{group.agent.length}）
                          </div>
                          {group.agent.length === 0 ? (
                            <p className="text-muted">该文件无发现</p>
                          ) : (
                            group.agent.map((f) => {
                              const body = String(
                                f.content ?? f.summary ?? f.title ?? '—',
                              );
                              return (
                                <button
                                  className="w-full space-y-1 rounded border border-border bg-surface p-2.5 text-left transition hover:border-accent/50"
                                  key={String(
                                    f.id ??
                                      `${group.path}-agent-${String(f.line ?? '')}-${body.slice(0, 24)}`,
                                  )}
                                  onClick={() =>
                                    setSelectedFinding({
                                      side: 'agent',
                                      finding: f,
                                    })
                                  }
                                  type="button"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <Badge variant="outline">
                                      {String(f.severity ?? 'medium')}
                                    </Badge>
                                    <span className="inline-flex items-center gap-1 text-[11px] text-accent">
                                      <Eye className="size-3" />
                                      查看证据
                                    </span>
                                  </div>
                                  <div className="line-clamp-3 font-medium text-foreground">
                                    {String(
                                      f.title ?? f.summary ?? f.content ?? '—',
                                    )}
                                  </div>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* 单条发现证据抽屉 */}
      <Sheet
        onOpenChange={(open) => {
          if (!open) setSelectedFinding(null);
        }}
        open={Boolean(selectedFinding)}
      >
        <SheetContent className="max-w-2xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              {selectedFinding?.side === 'agent'
                ? '自建 Agent 发现证据'
                : '基线 OCR 发现证据'}
            </SheetTitle>
            <SheetDescription>
              {String(
                selectedFinding?.finding.path ??
                  selectedFinding?.finding.file ??
                  '未指定文件',
              )}
              {selectedFinding?.finding.line != null
                ? `:${String(selectedFinding.finding.line)}`
                : ''}
            </SheetDescription>
          </SheetHeader>
          {selectedFinding ? (
            <div className="mt-4 space-y-3 text-xs">
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline">
                  级别：{String(selectedFinding.finding.severity ?? 'medium')}
                </Badge>
                {selectedFinding.finding.category ? (
                  <Badge variant="secondary">
                    {String(selectedFinding.finding.category)}
                  </Badge>
                ) : null}
              </div>
              <FindingDescription
                content={String(
                  selectedFinding.finding.content ??
                    selectedFinding.finding.summary ??
                    selectedFinding.finding.title ??
                    '',
                )}
              />
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* 运行与能力依据抽屉 */}
      <Sheet onOpenChange={setCapabilityOpen} open={capabilityOpen}>
        <SheetContent className="max-w-xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>双评审运行与能力依据</SheetTitle>
            <SheetDescription>
              展示本次对比所使用的方案版本、模型配置与双侧运行摘要。
            </SheetDescription>
          </SheetHeader>
          {detail ? (
            <dl className="mt-4 space-y-2.5 text-xs">
              <div className="rounded-lg border border-border px-3 py-2">
                <dt className="text-[11px] text-muted">对比 ID 与状态</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  #{String(detail.id ?? activeComparisonId ?? '—')} ·{' '}
                  {STATUS_LABELS[statusStr] ?? statusStr}
                </dd>
              </div>
              <div className="rounded-lg border border-border px-3 py-2">
                <dt className="text-[11px] text-muted">评审范围 SHA</dt>
                <dd className="mt-0.5 font-mono text-foreground">
                  {baseSha || '—'} → {headSha || '—'}
                </dd>
              </div>
              <div className="rounded-lg border border-border px-3 py-2">
                <dt className="text-[11px] text-muted">自建 Agent 方案</dt>
                <dd className="mt-0.5 text-foreground">
                  {String(
                    agentSide?.scheme_name ??
                      detail.scheme_name ??
                      (detail.scheme_id
                        ? `方案 #${String(detail.scheme_id)}`
                        : '平台默认方案'),
                  )}
                </dd>
              </div>
              <div className="rounded-lg border border-border px-3 py-2">
                <dt className="text-[11px] text-muted">执行模型</dt>
                <dd className="mt-0.5 font-mono text-foreground">
                  {String(agentSide?.model ?? detail.model ?? '继承默认')}
                </dd>
              </div>
            </dl>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* 触发双评审确认弹窗 */}
      <Dialog onOpenChange={setConfirmRunOpen} open={confirmRunOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>运行自建 Agent 双评审对比？</DialogTitle>
            <DialogDescription>
              将基于当前固定差异范围在后台异步运行自建 Agent
              并对照基线结论（配置模式：
              {configMode === 'original'
                ? '复现原对比配置'
                : '使用当前最新方案'}
              ），会产生额外模型调用费用。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setConfirmRunOpen(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={createComparison.isPending}
              onClick={() => {
                setConfirmRunOpen(false);
                setNotice(null);
                setErrorMsg(null);
                createComparison.mutate();
              }}
              type="button"
            >
              确认发起
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 试点开关确认弹窗 */}
      <Dialog onOpenChange={setConfirmPilotOpen} open={confirmPilotOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pilotEnabled
                ? '关闭该项目 Agent 试点？'
                : '开启该项目 Agent 试点？'}
            </DialogTitle>
            <DialogDescription>
              {pilotEnabled
                ? '关闭后该项目后续新任务将停止自动进行自建 Agent 试点评审。'
                : '开启后该项目后续任务将启用自建 Agent 评审能力。'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setConfirmPilotOpen(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={togglePilot.isPending}
              onClick={() => {
                setConfirmPilotOpen(false);
                setNotice(null);
                setErrorMsg(null);
                togglePilot.mutate(!pilotEnabled);
              }}
              type="button"
            >
              确认
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
