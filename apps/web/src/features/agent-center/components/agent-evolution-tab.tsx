'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpCircle,
  Ban,
  ChevronDown,
  ExternalLink,
  Eye,
  Layers,
  Play,
  RotateCcw,
} from 'lucide-react';
import { useState } from 'react';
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
  TableIconActions,
  TableIconButton,
  TableIconDivider,
  TableIconLink,
} from '@/components/ui/icon-action';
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
import { agentCenterKeys } from '../api/keys';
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

const RUN_STATUS_META: Record<
  string,
  {
    label: string;
    variant: 'success' | 'warning' | 'destructive' | 'secondary' | 'outline';
  }
> = {
  queued: { label: '排队中', variant: 'secondary' },
  running: { label: '执行中', variant: 'outline' },
  skipped: { label: '已跳过', variant: 'secondary' },
  rejected: { label: '门禁拦截', variant: 'warning' },
  published: { label: '已发布', variant: 'success' },
  rolled_back: { label: '已回滚', variant: 'destructive' },
  failed: { label: '失败', variant: 'destructive' },
};

const SKILL_DIFF_ACTIONS: Record<
  string,
  { label: string; variant: 'success' | 'warning' | 'destructive' | 'outline' }
> = {
  add: { label: '新增', variant: 'success' },
  merge: { label: '合并', variant: 'outline' },
  refine: { label: '精炼', variant: 'outline' },
  retire: { label: '淘汰', variant: 'destructive' },
};

function formatPercent(value: unknown): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return '—';
  return `${(value * 100).toFixed(1)}%`;
}

function formatRunGateSummary(run: Record<string, unknown>): string {
  const g =
    run.gate_metrics && typeof run.gate_metrics === 'object'
      ? (run.gate_metrics as Record<string, unknown>)
      : null;
  if (!g || g.missed_total === undefined) {
    if (run.status === 'failed' && typeof run.reason === 'string') {
      const raw = run.reason.trim();
      return /^['"][a-zA-Z0-9_]+['"]$/.test(raw)
        ? `历史批次字段读取异常（${raw}）`
        : raw;
    }
    return String(run.reason ?? '—');
  }
  return `修复 ${Number(g.missed_repaired ?? 0)}/${Number(g.missed_total)} · 锚点 ${formatPercent(g.anchor_retention_rate)}`;
}

/** Tab 3: 自建 Agent 追平度看板、四维归因进度条、进化时间轴、Skill Diff 与一键回滚抽屉及待观察样本池。 */
export function AgentEvolutionTab({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [sampleFilter, setSampleFilter] = useState('pending_observation');
  const [detailRunId, setDetailRunId] = useState<number | null>(null);
  const [confirmTriggerOpen, setConfirmTriggerOpen] = useState(false);
  const [confirmRollback, setConfirmRollback] = useState<{
    id: number;
    basisSchemeId: number;
  } | null>(null);
  const [showFinetuning, setShowFinetuning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const dashboardQuery = useQuery(agentEvolutionDashboardQuery(days));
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
  const recentRuns = Array.isArray(dash?.recent_runs)
    ? (dash.recent_runs as Array<Record<string, unknown>>)
    : (runsQuery.data ?? []);
  const samples = samplesQuery.data ?? [];

  const attribution = (dash?.attribution ?? {}) as Record<string, unknown>;
  const missingSkill = Number(attribution.missing_skill ?? 0);
  const truncatedBudget = Number(attribution.truncated_budget ?? 0);
  const missingCrossFile = Number(attribution.missing_cross_file_context ?? 0);
  const projectSpecific = Number(attribution.project_specific ?? 0);
  const totalMissedAttr =
    missingSkill + truncatedBudget + missingCrossFile + projectSpecific;
  const crossFileRatio =
    totalMissedAttr > 0 ? missingCrossFile / totalMissedAttr : 0;

  const performance = (dash?.performance ?? {}) as Record<string, unknown>;
  const finetuning = (dash?.finetuning ?? null) as Record<
    string,
    unknown
  > | null;
  const sftCurrent =
    Number(finetuning?.sft_positive_count ?? 0) +
    Number(finetuning?.clean_silent_count ?? 0);
  const sftTarget = Math.max(1, Number(finetuning?.sft_target ?? 200));
  const dpoCurrent = Number(finetuning?.dpo_negative_count ?? 0);
  const dpoTarget = Math.max(1, Number(finetuning?.dpo_target ?? 100));

  const matchedPositive = Number(dash?.matched_positive ?? 0);
  const missedPositive = Number(dash?.missed_positive ?? 0);
  const undigestedMissing = Number(dash?.undigested_missing_skill ?? 0);

  const runDetail = runDetailQuery.data;
  const detailGates =
    runDetail?.gate_metrics && typeof runDetail.gate_metrics === 'object'
      ? (runDetail.gate_metrics as Record<string, unknown>)
      : null;
  const failedGates = Array.isArray(detailGates?.failed_gates)
    ? (detailGates.failed_gates as string[])
    : [];
  const skillDiffs = Array.isArray(runDetail?.skill_diff)
    ? (runDetail.skill_diff as Array<Record<string, unknown>>)
    : [];

  async function confirmManualTrigger() {
    setConfirmTriggerOpen(false);
    setNotice(null);
    setErrorMsg(null);
    try {
      const created = (await triggerEvo.mutateAsync({
        window_days: days,
        force: false,
      })) as Record<string, unknown> | undefined;
      setNotice(
        created?.id != null
          ? `已入队手动进化批次 #${String(created.id)}`
          : '已触发自建 Agent 进化任务',
      );
      void dashboardQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '触发进化失败');
    }
  }

  async function confirmRollbackSubmit() {
    if (!confirmRollback) return;
    const { id } = confirmRollback;
    setConfirmRollback(null);
    setNotice(null);
    setErrorMsg(null);
    try {
      await rollbackEvo.mutateAsync(id);
      setNotice('已回滚至上一稳定方案并暂停自动发布');
      void dashboardQuery.refetch();
      void runDetailQuery.refetch();
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.catalog(),
      });
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.shadowSettings(),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '回滚进化失败');
    }
  }

  return (
    <div className="space-y-4">
      {/* 顶部时间窗与操作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <fieldset
          aria-label="进化统计窗口"
          className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5"
        >
          {([7, 30, 90] as const).map((d) => (
            <Button
              key={d}
              onClick={() => setDays(d)}
              size="sm"
              type="button"
              variant={days === d ? 'default' : 'ghost'}
            >
              近 {d} 天
            </Button>
          ))}
        </fieldset>

        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => setSamplesOpen(true)}
            size="sm"
            variant="outline"
          >
            <Layers className="mr-1.5 size-3.5" />
            待观察池 ({Number(dash?.pending_observation_count ?? 0)})
          </Button>
          {canEdit ? (
            <Button
              disabled={triggerEvo.isPending}
              onClick={() => setConfirmTriggerOpen(true)}
              size="sm"
            >
              <Play className="mr-1.5 size-3.5" />
              {triggerEvo.isPending ? '触发中…' : '手动触发进化'}
            </Button>
          ) : null}
        </div>
      </div>

      {notice ? (
        <div
          className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success"
          role="status"
        >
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

      {/* 4 张语义化追平度核心指标卡 */}
      {dashboardQuery.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : dash ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardContent className="space-y-1 p-4">
                <div className="text-xs text-muted">
                  对 OCR 有效发现语义召回率
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-bold text-foreground">
                    {formatPercent(dash.semantic_recall_rate)}
                  </span>
                  <Badge variant="outline">
                    {matchedPositive}/{matchedPositive + missedPositive}
                  </Badge>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-1 p-4">
                <div className="text-xs text-muted">当前默认方案</div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-2xl font-bold text-foreground">
                    #{String(dash.default_scheme_id ?? '—')}
                  </span>
                  {dash.default_scheme_name ? (
                    <Badge variant="secondary">
                      {String(dash.default_scheme_name)}
                    </Badge>
                  ) : null}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-1 p-4">
                <div className="text-xs text-muted">待消化缺 Skill 漏报</div>
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-bold text-foreground">
                    {undigestedMissing}
                  </span>
                  <Badge
                    variant={undigestedMissing >= 3 ? 'success' : 'secondary'}
                  >
                    {undigestedMissing >= 3 ? '已达进化门槛' : '满 3 条触发'}
                  </Badge>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-1 p-4">
                <div className="text-xs text-muted">近窗口影子双跑</div>
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-bold text-foreground">
                    {Number(performance.completed_shadow_runs ?? 0)}
                  </span>
                  <Badge
                    variant={
                      Number(performance.failed_shadow_runs ?? 0) > 0
                        ? 'warning'
                        : 'secondary'
                    }
                  >
                    失败 {Number(performance.failed_shadow_runs ?? 0)}
                  </Badge>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* 四维漏报归因分布进度条 */}
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
              <CardTitle className="text-sm">四维漏报归因分布</CardTitle>
              {crossFileRatio >= 0.4 ? (
                <Badge variant="warning">
                  跨文件上下文占比 ≥ 40% · 建议补充补查规则
                </Badge>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              {[
                {
                  key: 'missing_skill',
                  label: '缺通用 Skill',
                  count: missingSkill,
                },
                {
                  key: 'truncated_budget',
                  label: '分页/预算截断',
                  count: truncatedBudget,
                },
                {
                  key: 'missing_cross_file_context',
                  label: '缺跨文件上下文',
                  count: missingCrossFile,
                },
                {
                  key: 'project_specific',
                  label: '单项目约定（待观察池）',
                  count: projectSpecific,
                },
              ].map((item) => {
                const pct =
                  totalMissedAttr > 0
                    ? Math.round((item.count / totalMissedAttr) * 100)
                    : 0;
                return (
                  <div className="space-y-1" key={item.key}>
                    <div className="flex items-center justify-between">
                      <span className="text-foreground">{item.label}</span>
                      <strong className="text-foreground">
                        {item.count} ({pct}%)
                      </strong>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className="h-full bg-accent transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </>
      ) : null}

      {/* 自动进化版本时间轴（7 列） */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">
            自动进化版本时间轴（{recentRuns.length}）
          </CardTitle>
        </CardHeader>
        <CardContent>
          {runsQuery.isPending && recentRuns.length === 0 ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <div className="overflow-x-auto">
              <Table className="min-w-[760px] table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[10%]">批次</TableHead>
                    <TableHead className="w-[12%]">触发</TableHead>
                    <TableHead className="w-[18%]">方案变更</TableHead>
                    <TableHead className="w-[13%]">状态</TableHead>
                    <TableHead className="w-[23%]">门禁摘要</TableHead>
                    <TableHead className="w-[17%]">开始时间</TableHead>
                    <TableHead className="w-[72px] text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recentRuns.length === 0 ? (
                    <TableRow>
                      <TableCell
                        className="h-32 text-center text-sm text-muted"
                        colSpan={7}
                      >
                        尚未执行自动进化批次。
                      </TableCell>
                    </TableRow>
                  ) : null}
                  {recentRuns.map((run) => {
                    const id = Number(run.id);
                    const status = String(run.status ?? 'unknown');
                    const statusMeta = RUN_STATUS_META[status] ?? {
                      label: status,
                      variant: 'secondary' as const,
                    };
                    const basisId = run.basis_scheme_id;
                    const candidateId = run.candidate_scheme_id;
                    return (
                      <TableRow key={id}>
                        <TableCell className="font-mono text-xs">
                          #{id}
                        </TableCell>
                        <TableCell className="text-xs text-muted">
                          {run.trigger_source === 'scheduled'
                            ? '每日定时'
                            : '手动'}
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {candidateId != null
                            ? `#${String(basisId ?? '—')} → #${String(candidateId)}`
                            : `#${String(basisId ?? '—')}（未生成新方案）`}
                        </TableCell>
                        <TableCell>
                          <Badge variant={statusMeta.variant}>
                            {statusMeta.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-xs truncate text-xs text-muted">
                          <span
                            className={
                              status === 'failed' ? 'text-danger' : undefined
                            }
                            title={String(run.reason ?? '')}
                          >
                            {formatRunGateSummary(run)}
                          </span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted">
                          {String(run.started_at ?? run.created_at ?? '—')}
                        </TableCell>
                        <TableCell className="text-right">
                          <TableIconActions className="justify-end">
                            <TableIconButton
                              hint="查看进化详情"
                              icon={<Eye className="size-[15px]" />}
                              label="详情"
                              onClick={() => setDetailRunId(id)}
                            />
                          </TableIconActions>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 可折叠 SFT / DPO 微调训练样本积累 */}
      {finetuning ? (
        <Card>
          <CardHeader className="pb-2">
            <button
              className="flex w-full items-center justify-between text-left"
              onClick={() => setShowFinetuning((v) => !v)}
              type="button"
            >
              <div className="flex items-center gap-2">
                <CardTitle className="text-sm">
                  微调训练样本积累（SFT / DPO）
                </CardTitle>
                <Badge variant={finetuning.ready ? 'success' : 'secondary'}>
                  {finetuning.ready ? '已达启动条件' : '持续沉淀中'}
                </Badge>
              </div>
              <ChevronDown
                className={`size-4 text-muted transition-transform ${showFinetuning ? 'rotate-180' : ''}`}
              />
            </button>
          </CardHeader>
          {showFinetuning ? (
            <CardContent className="space-y-3 text-xs">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span>SFT 样本（正例 + 静默页）</span>
                  <strong>
                    {sftCurrent} / {sftTarget}
                  </strong>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    className="h-full bg-accent transition-all"
                    style={{
                      width: `${Math.min(100, Math.round((sftCurrent / sftTarget) * 100))}%`,
                    }}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span>DPO 误报反例对</span>
                  <strong>
                    {dpoCurrent} / {dpoTarget}
                  </strong>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    className="h-full bg-accent transition-all"
                    style={{
                      width: `${Math.min(100, Math.round((dpoCurrent / dpoTarget) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            </CardContent>
          ) : null}
        </Card>
      ) : null}

      {/* 待观察样本池抽屉（3 列表格） */}
      <Sheet onOpenChange={setSamplesOpen} open={samplesOpen}>
        <SheetContent className="max-w-3xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>单项目待观察样本池</SheetTitle>
            <SheetDescription>
              筛选并标记可泛化样本用于下一轮 Skill 自动进化。
            </SheetDescription>
          </SheetHeader>
          <div className="mt-4 space-y-3 text-xs">
            <select
              aria-label="样本状态筛选"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
              onChange={(e) => setSampleFilter(e.target.value)}
              value={sampleFilter}
            >
              <option value="pending_observation">待观察</option>
              <option value="">全部样本</option>
              <option value="generalizable">可泛化</option>
              <option value="ignored">已忽略</option>
            </select>

            {samplesQuery.isPending ? (
              <Skeleton className="h-28 w-full" />
            ) : samples.length === 0 ? (
              <p className="py-8 text-center text-muted">当前无待观察样本</p>
            ) : (
              <Table className="table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[34%]">仓库与位置</TableHead>
                    <TableHead className="w-[48%]">模式摘要与依据</TableHead>
                    <TableHead className="w-[124px] text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {samples.map((s) => {
                    const sid = Number(s.id);
                    const jobId =
                      typeof s.job_id === 'number' && s.job_id > 0
                        ? s.job_id
                        : null;
                    return (
                      <TableRow key={sid}>
                        <TableCell className="align-top text-xs">
                          <div className="truncate font-medium text-foreground">
                            {String(s.repository_name ?? `样本 #${sid}`)}
                          </div>
                          <code className="break-all font-mono text-[11px] text-muted">
                            {String(s.path ?? '—')}
                            {s.line != null ? `:${String(s.line)}` : ''}
                          </code>
                        </TableCell>
                        <TableCell className="align-top text-xs">
                          <div className="text-foreground">
                            {String(s.abstracted_pattern ?? s.summary ?? '—')}
                          </div>
                          {s.judge_rationale ? (
                            <p className="mt-1 text-[11px] text-muted">
                              {String(s.judge_rationale)}
                            </p>
                          ) : null}
                        </TableCell>
                        <TableCell className="align-top text-right">
                          <TableIconActions className="justify-end">
                            {jobId ? (
                              <TableIconLink
                                hint={`查看任务 #${jobId}`}
                                href={`/jobs/${jobId}`}
                                icon={<ExternalLink className="size-[15px]" />}
                                label={`查看任务 #${jobId}`}
                              />
                            ) : null}
                            {canEdit ? (
                              <>
                                <TableIconButton
                                  disabled={updateSample.isPending}
                                  hint="升入全局池"
                                  icon={
                                    <ArrowUpCircle className="size-[15px]" />
                                  }
                                  label="升入全局池"
                                  onClick={() =>
                                    updateSample.mutate({
                                      sampleId: sid,
                                      status: 'generalizable',
                                    })
                                  }
                                />
                                <TableIconDivider />
                                <TableIconButton
                                  disabled={updateSample.isPending}
                                  hint="忽略样本"
                                  icon={<Ban className="size-[15px]" />}
                                  label="忽略"
                                  onClick={() =>
                                    updateSample.mutate({
                                      sampleId: sid,
                                      status: 'ignored',
                                    })
                                  }
                                  tone="danger"
                                />
                              </>
                            ) : null}
                          </TableIconActions>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* 结构化进化批次详情抽屉（三道防线成绩单 + Skill 并排 Diff + 一键回滚） */}
      <Sheet
        onOpenChange={(open) => {
          if (!open) setDetailRunId(null);
        }}
        open={detailRunId !== null}
      >
        <SheetContent className="max-w-3xl overflow-y-auto">
          <SheetHeader className="flex flex-row flex-wrap items-start justify-between gap-2 pr-6">
            <div>
              <SheetTitle>进化批次 #{detailRunId ?? ''}</SheetTitle>
              <SheetDescription>
                查看配对回放三道防线成绩单与 Skill 文本并排变更。
              </SheetDescription>
            </div>
            {canEdit && runDetail?.status === 'published' ? (
              <Button
                disabled={rollbackEvo.isPending}
                onClick={() =>
                  setConfirmRollback({
                    id: Number(runDetail.id),
                    basisSchemeId: Number(runDetail.basis_scheme_id ?? 1),
                  })
                }
                size="sm"
                variant="destructive"
              >
                <RotateCcw className="mr-1 size-3.5" />
                一键回滚至 #{Number(runDetail.basis_scheme_id ?? 1)}
              </Button>
            ) : null}
          </SheetHeader>

          {runDetailQuery.isPending ? (
            <div className="mt-4 space-y-3">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : runDetail ? (
            <div className="mt-4 space-y-4 text-xs">
              <dl className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-secondary/15 p-3 sm:grid-cols-2">
                <div>
                  <dt className="text-[11px] text-muted">状态</dt>
                  <dd className="mt-0.5">
                    <Badge
                      variant={
                        RUN_STATUS_META[String(runDetail.status ?? '')]
                          ?.variant ?? 'secondary'
                      }
                    >
                      {RUN_STATUS_META[String(runDetail.status ?? '')]?.label ??
                        String(runDetail.status ?? '—')}
                    </Badge>
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">触发来源</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {runDetail.trigger_source === 'scheduled'
                      ? '每日定时'
                      : '手动触发'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">基线 → 候选方案</dt>
                  <dd className="mt-0.5 font-mono font-medium text-foreground">
                    #{String(runDetail.basis_scheme_id ?? '—')} → #
                    {String(runDetail.candidate_scheme_id ?? '—')}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">原因</dt>
                  <dd className="mt-0.5 text-foreground">
                    {String(runDetail.reason ?? '—')}
                  </dd>
                </div>
              </dl>

              {detailGates && Object.keys(detailGates).length > 0 ? (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">
                      配对回放与三道防线成绩单
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-lg border border-border p-2.5">
                        <div className="text-[11px] text-muted">漏报修复</div>
                        <div className="mt-1 text-lg font-bold text-foreground">
                          {Number(detailGates.missed_repaired ?? 0)} /{' '}
                          {Number(detailGates.missed_total ?? 0)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border p-2.5">
                        <div className="text-[11px] text-muted">锚点保留率</div>
                        <div className="mt-1 text-lg font-bold text-foreground">
                          {formatPercent(detailGates.anchor_retention_rate)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border p-2.5">
                        <div className="text-[11px] text-muted">
                          额外发现核验率
                        </div>
                        <div className="mt-1 text-lg font-bold text-foreground">
                          {formatPercent(
                            detailGates.extra_findings_verified_rate,
                          )}
                        </div>
                      </div>
                    </div>
                    {failedGates.length > 0 ? (
                      <div
                        className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-warning"
                        role="alert"
                      >
                        未通过门禁：{failedGates.join('、')}
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              ) : null}

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">
                    Skill 文本变更（{skillDiffs.length} 项）
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {skillDiffs.length === 0 ? (
                    <p className="py-4 text-center text-muted">
                      本批次无 Skill 改动
                    </p>
                  ) : (
                    skillDiffs.map((entry, idx) => {
                      const actionKey = String(entry.action ?? 'refine');
                      const actionMeta = SKILL_DIFF_ACTIONS[actionKey] ?? {
                        label: actionKey,
                        variant: 'outline' as const,
                      };
                      const before = (entry.before ?? null) as Record<
                        string,
                        unknown
                      > | null;
                      const after = (entry.after ?? null) as Record<
                        string,
                        unknown
                      > | null;
                      return (
                        <div
                          className="space-y-2 rounded-lg border border-border p-3"
                          key={`${actionKey}-${String(entry.after_skill_id ?? entry.before_skill_id ?? idx)}`}
                        >
                          <div className="flex items-center gap-2">
                            <Badge variant={actionMeta.variant}>
                              {actionMeta.label}
                            </Badge>
                            <span className="font-semibold text-foreground">
                              {String(after?.name ?? before?.name ?? 'Skill')}
                            </span>
                          </div>
                          {entry.rationale ? (
                            <p className="text-muted">
                              {String(entry.rationale)}
                            </p>
                          ) : null}
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <div className="space-y-1">
                              <div className="text-[11px] font-medium text-muted">
                                变更前{' '}
                                {before?.pattern
                                  ? `(${String(before.pattern)})`
                                  : ''}
                              </div>
                              <div className="max-h-56 overflow-auto whitespace-pre-wrap rounded border border-border bg-secondary/20 p-2 font-mono text-[11px] text-foreground">
                                {before?.body
                                  ? String(before.body)
                                  : '（新增，无旧版本）'}
                              </div>
                            </div>
                            <div className="space-y-1">
                              <div className="text-[11px] font-medium text-accent">
                                变更后{' '}
                                {after?.pattern
                                  ? `(${String(after.pattern)})`
                                  : ''}
                              </div>
                              <div className="max-h-56 overflow-auto whitespace-pre-wrap rounded border border-accent/30 bg-accent/5 p-2 font-mono text-[11px] text-foreground">
                                {after?.body
                                  ? String(after.body)
                                  : '（已淘汰）'}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </CardContent>
              </Card>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* 手动触发进化确认弹窗 */}
      <Dialog onOpenChange={setConfirmTriggerOpen} open={confirmTriggerOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>入队一次自动 Skill 进化与回放？</DialogTitle>
            <DialogDescription>
              将在后台独立执行（统计窗口近 {days} 天），不影响正常代码评审。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setConfirmTriggerOpen(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={triggerEvo.isPending}
              onClick={() => void confirmManualTrigger()}
              type="button"
            >
              确认入队
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 一键回滚确认弹窗 */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setConfirmRollback(null);
        }}
        open={Boolean(confirmRollback)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>回滚进化批次 #{confirmRollback?.id}？</DialogTitle>
            <DialogDescription>
              将平台默认方案切回 #{confirmRollback?.basisSchemeId ?? 1}
              ，并暂停下一轮自动发布。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setConfirmRollback(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={rollbackEvo.isPending}
              onClick={() => void confirmRollbackSubmit()}
              type="button"
              variant="destructive"
            >
              确认回滚
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
