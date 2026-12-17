'use client';

import { useQuery } from '@tanstack/react-query';
import { Eye, Layers, Play, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useRollbackEvolutionRunMutation,
  useTriggerManualEvolutionMutation,
  useUpdateEvolutionSampleStatusMutation,
} from '../api/mutations';
import {
  agentEvolutionDashboardQuery,
  agentEvolutionRunDetailQuery,
  agentEvolutionRunsQuery,
  agentEvolutionSamplesQuery,
} from '../api/queries';

/** Tab 3: 追平度看板、待观察样本池抽屉、手动触发进化与进化记录详情/回滚抽屉。 */
export function AgentEvolutionTab({ canEdit }: { canEdit: boolean }) {
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [sampleFilter, setSampleFilter] = useState('');
  const [detailRunId, setDetailRunId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const dashboardQuery = useQuery(agentEvolutionDashboardQuery());
  const runsQuery = useQuery(agentEvolutionRunsQuery());
  const samplesQuery = useQuery({
    ...agentEvolutionSamplesQuery(sampleFilter),
    enabled: samplesOpen,
  });
  const runDetailQuery = useQuery({
    ...agentEvolutionRunDetailQuery(detailRunId ?? 0),
    enabled: detailRunId !== null,
  });

  const triggerEvo = useTriggerManualEvolutionMutation();
  const rollbackEvo = useRollbackEvolutionRunMutation();
  const updateSample = useUpdateEvolutionSampleStatusMutation();

  const dash = dashboardQuery.data;
  const runs = runsQuery.data ?? [];
  const samples = samplesQuery.data ?? [];

  async function handleManualTrigger() {
    if (!window.confirm('确认手动触发一次自动进化分析与配对回放？')) return;
    setNotice(null);
    setErrorMsg(null);
    try {
      await triggerEvo.mutateAsync({ window_days: 14, force: false });
      setNotice('已触发自建 Agent 进化任务');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '触发进化失败');
    }
  }

  async function handleRollback(runId: number) {
    if (!window.confirm(`确认回滚进化记录 #${runId} 的 Skill 与方案变更？`)) {
      return;
    }
    setNotice(null);
    setErrorMsg(null);
    try {
      await rollbackEvo.mutateAsync(runId);
      setNotice(`已回滚进化记录 #${runId}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '回滚进化失败');
    }
  }

  const metricEntries = Object.entries(dash ?? {}).filter(
    ([, val]) => typeof val === 'number' || typeof val === 'string',
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => setSamplesOpen(true)}
            size="sm"
            variant="outline"
          >
            <Layers className="mr-1.5 size-3.5" />
            待观察样本池
          </Button>
          {canEdit ? (
            <Button
              disabled={triggerEvo.isPending}
              onClick={() => void handleManualTrigger()}
              size="sm"
            >
              <Play className="mr-1.5 size-3.5" />
              {triggerEvo.isPending ? '触发中…' : '手动触发进化'}
            </Button>
          ) : null}
        </div>
      </div>

      {notice ? (
        <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
          {notice}
        </div>
      ) : null}
      {errorMsg ? (
        <div
          className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {errorMsg}
        </div>
      ) : null}

      {/* 追平度核心指标 */}
      {dashboardQuery.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : metricEntries.length > 0 ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {metricEntries.slice(0, 8).map(([key, val]) => (
            <Card key={key}>
              <CardContent className="p-3.5">
                <div className="text-[11px] text-muted">{key}</div>
                <div className="mt-1 text-lg font-bold text-foreground">
                  {String(val)}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      {/* 进化运行记录表 */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">
            进化运行历史（{runs.length}）
          </CardTitle>
        </CardHeader>
        <CardContent>
          {runsQuery.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : runs.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted">
              暂无进化运行记录。
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>ID</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>样本数 / 结论</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((run) => {
                  const id = Number(run.id);
                  const status = String(run.status ?? 'unknown');
                  const basisId = run.basis_scheme_id;
                  const candidateId = run.candidate_scheme_id;
                  const reasonText = String(run.reason ?? run.summary ?? '');
                  const gateMetrics =
                    run.gate_metrics && typeof run.gate_metrics === 'object'
                      ? (run.gate_metrics as Record<string, unknown>)
                      : null;
                  return (
                    <TableRow key={id}>
                      <TableCell className="font-mono text-xs">
                        <div>#{id}</div>
                        {basisId != null || candidateId != null ? (
                          <div className="text-[11px] text-muted">
                            方案 #{String(basisId ?? '-')} → #
                            {String(candidateId ?? '-')}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            status === 'published' || status === 'completed'
                              ? 'success'
                              : status === 'failed'
                                ? 'destructive'
                                : 'secondary'
                          }
                        >
                          {status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted">
                        <div>
                          {reasonText ||
                            (run.sample_count != null
                              ? `${String(run.sample_count)} 个样本`
                              : '—')}
                        </div>
                        {gateMetrics && gateMetrics.recall_delta != null ? (
                          <div className="text-[11px] text-foreground">
                            召回变化：{String(gateMetrics.recall_delta)}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            onClick={() => setDetailRunId(id)}
                            size="sm"
                            variant="ghost"
                          >
                            <Eye className="mr-1 size-3.5" />
                            详情与 Diff
                          </Button>
                          {canEdit && status === 'published' ? (
                            <Button
                              disabled={rollbackEvo.isPending}
                              onClick={() => void handleRollback(id)}
                              size="sm"
                              variant="outline"
                            >
                              <RotateCcw className="mr-1 size-3" />
                              一键回滚
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* 待观察样本池抽屉 */}
      <Sheet onOpenChange={setSamplesOpen} open={samplesOpen}>
        <SheetContent className="max-w-2xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>待观察样本池</SheetTitle>
            <SheetDescription>
              筛选并标记可泛化样本用于下一轮 Skill 自动进化。
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-3 text-xs">
            <select
              aria-label="样本状态筛选"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
              onChange={(e) => setSampleFilter(e.target.value)}
              value={sampleFilter}
            >
              <option value="">全部样本</option>
              <option value="pending_observation">待观察</option>
              <option value="generalizable">可泛化</option>
              <option value="ignored">已忽略</option>
            </select>
            {samples.length === 0 ? (
              <p className="py-6 text-center text-muted">暂无匹配样本。</p>
            ) : (
              samples.map((s) => {
                const sid = Number(s.id);
                const genStatus = String(
                  s.generalization_status ?? s.status ?? 'pending_observation',
                );
                const jobId =
                  typeof s.job_id === 'number' && s.job_id > 0
                    ? s.job_id
                    : null;
                const pathLine = [
                  String(s.path ?? ''),
                  s.line != null ? `:${String(s.line)}` : '',
                ].join('');
                return (
                  <div
                    className="space-y-2 rounded-lg border border-border p-3"
                    key={sid}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-foreground">
                          样本 #{sid}
                        </span>
                        {s.repository_name ? (
                          <span className="text-muted">
                            · {String(s.repository_name)}
                          </span>
                        ) : null}
                        {jobId ? (
                          <Link
                            className="font-mono text-accent hover:underline"
                            href={`/jobs/${jobId}`}
                          >
                            任务 #{jobId}
                          </Link>
                        ) : null}
                      </div>
                      <Badge variant="outline">{genStatus}</Badge>
                    </div>
                    {pathLine ? (
                      <code className="block truncate font-mono text-[11px] text-muted">
                        {pathLine}
                      </code>
                    ) : null}
                    {s.abstracted_pattern || s.summary ? (
                      <p className="text-foreground">
                        {String(s.abstracted_pattern ?? s.summary)}
                      </p>
                    ) : null}
                    {s.judge_rationale ? (
                      <p className="text-muted">
                        判定依据：{String(s.judge_rationale)}
                      </p>
                    ) : null}
                    {canEdit ? (
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            ['generalizable', '标记可泛化'],
                            ['pending_observation', '待观察'],
                            ['ignored', '忽略'],
                          ] as const
                        ).map(([st, label]) => (
                          <Button
                            disabled={updateSample.isPending}
                            key={st}
                            onClick={() =>
                              updateSample.mutate({ sampleId: sid, status: st })
                            }
                            size="sm"
                            variant="outline"
                          >
                            {label}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* 进化记录详情抽屉 */}
      <Sheet
        onOpenChange={(open) => {
          if (!open) setDetailRunId(null);
        }}
        open={detailRunId !== null}
      >
        <SheetContent className="max-w-2xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>进化详情 #{detailRunId ?? ''}</SheetTitle>
            <SheetDescription>
              查看 Skill Diff、配对回放指标对比与决策原因。
            </SheetDescription>
          </SheetHeader>
          {runDetailQuery.isPending ? (
            <Skeleton className="h-32 w-full" />
          ) : (
            <pre className="overflow-auto rounded-lg bg-secondary/30 p-3 font-mono text-[11px]">
              {JSON.stringify(runDetailQuery.data ?? {}, null, 2)}
            </pre>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
