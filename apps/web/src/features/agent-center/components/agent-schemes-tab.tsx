'use client';

import { useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  ExternalLink,
  Play,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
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
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { FileLookup, McpLookup } from '@/lib/legacy-api-client';
import {
  useCreateAgentSchemeMutation,
  useCreateSchemeTrialComparisonMutation,
  usePreviewSchemeOnJobMutation,
  useSaveShadowSettingsMutation,
  useSetDefaultSchemeMutation,
  useToggleSchemePublicationMutation,
} from '../api/mutations';
import {
  agentCatalogQuery,
  agentModelProfilesQuery,
  agentSchemeTrialsQuery,
  agentShadowSettingsQuery,
} from '../api/queries';

type StepType = 'skills' | 'read_file' | 'mcp';

const STEP_LABELS: Record<StepType, string> = {
  skills: '1. 匹配 Skill 规范',
  read_file: '2. 按需读取仓内上下文文件',
  mcp: '3. 调用 MCP 外部检索工具',
};

interface EditableFileRule {
  uid: string;
  pattern: string;
  path: string;
  lines: string;
}

/** Tab 1: 存量自建 Agent 评审方案、步骤编排（files/mcp/skills）、命中预览、历史任务试跑与完整全局影子设置。 */
export function AgentSchemesTab({ canEdit }: { canEdit: boolean }) {
  const router = useRouter();
  const catalogQuery = useQuery(agentCatalogQuery());
  const shadowQuery = useQuery(agentShadowSettingsQuery());
  const modelsQuery = useQuery(agentModelProfilesQuery());

  const createScheme = useCreateAgentSchemeMutation();
  const togglePub = useToggleSchemePublicationMutation();
  const setDefault = useSetDefaultSchemeMutation();
  const previewJob = usePreviewSchemeOnJobMutation();
  const createTrial = useCreateSchemeTrialComparisonMutation();
  const saveShadow = useSaveShadowSettingsMutation();

  // 方案详情与新建/克隆弹窗
  const [selectedSchemeId, setSelectedSchemeId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [basisId, setBasisId] = useState<number | null>(null);
  const [schemeName, setSchemeName] = useState('');
  const [steps, setSteps] = useState<StepType[]>(['skills', 'read_file']);
  const [selectedSkillIds, setSelectedSkillIds] = useState<number[]>([]);
  const [fileRules, setFileRules] = useState<EditableFileRule[]>([]);
  const [mcpServiceId, setMcpServiceId] = useState('');
  const [mcpTool, setMcpTool] = useState('');
  const [mcpPattern, setMcpPattern] = useState('**/*');
  const [mcpQuery, setMcpQuery] = useState('');
  const [mcpArgument, setMcpArgument] = useState('query');
  const [mcpFailure, setMcpFailure] = useState<'continue' | 'stop'>('continue');

  // 历史任务预览与试跑弹窗
  const [trialSchemeId, setTrialSchemeId] = useState<number | null>(null);
  const [trialJobId, setTrialJobId] = useState('');
  const [previewResult, setPreviewResult] = useState<Record<
    string,
    unknown
  > | null>(null);

  // 完整全局影子与自动进化设置（含全部 8 项扩展字段，0 表示不限额）
  const [autoShadow, setAutoShadow] = useState(false);
  const [autoPublish, setAutoPublish] = useState(false);
  const [autoRollback, setAutoRollback] = useState(true);
  const [dailyShadowTokens, setDailyShadowTokens] = useState('500000');
  const [dailyEvoTokens, setDailyEvoTokens] = useState('300000');
  const [scheduleTime, setScheduleTime] = useState('03:00');
  const [shadowConcurrency, setShadowConcurrency] = useState('2');
  const [shadowModelId, setShadowModelId] = useState('');
  const [judgeModelId, setJudgeModelId] = useState('');
  const [evoModelId, setEvoModelId] = useState('');
  const [pageLines, setPageLines] = useState('120');
  const [maxReads, setMaxReads] = useState('12');
  const [maxOutputTokens, setMaxOutputTokens] = useState('4096');
  const [timeoutSeconds, setTimeoutSeconds] = useState('180');
  const [shadowVersion, setShadowVersion] = useState(0);

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const trialsQuery = useQuery({
    ...agentSchemeTrialsQuery(trialSchemeId ?? 0),
    enabled: trialSchemeId !== null,
  });

  useEffect(() => {
    const cfg = shadowQuery.data;
    if (!cfg) return;
    setAutoShadow(Boolean(cfg.auto_shadow_enabled));
    setAutoPublish(Boolean(cfg.auto_publish_enabled));
    setAutoRollback(cfg.auto_rollback_enabled !== false);
    setDailyShadowTokens(String(cfg.daily_shadow_token_limit ?? 0));
    setDailyEvoTokens(String(cfg.daily_evolution_token_limit ?? 0));
    setScheduleTime(String(cfg.evolution_schedule_time ?? '03:00'));
    setShadowConcurrency(String(cfg.shadow_concurrency ?? 2));
    setShadowModelId(
      cfg.default_shadow_model_profile_id != null
        ? String(cfg.default_shadow_model_profile_id)
        : '',
    );
    setJudgeModelId(
      cfg.judge_model_profile_id != null
        ? String(cfg.judge_model_profile_id)
        : '',
    );
    setEvoModelId(
      cfg.evolution_model_profile_id != null
        ? String(cfg.evolution_model_profile_id)
        : '',
    );
    setPageLines(String(cfg.page_lines ?? 120));
    setMaxReads(String(cfg.max_reads ?? 12));
    setMaxOutputTokens(String(cfg.max_output_tokens ?? 4096));
    setTimeoutSeconds(String(cfg.timeout_seconds ?? 180));
    setShadowVersion(Number(cfg.version ?? 0));
  }, [shadowQuery.data]);

  const schemes = Array.isArray(catalogQuery.data?.schemes)
    ? (catalogQuery.data.schemes as Array<Record<string, unknown>>)
    : [];
  const skills = Array.isArray(catalogQuery.data?.skills)
    ? (catalogQuery.data.skills as Array<Record<string, unknown>>)
    : [];
  const services = Array.isArray(catalogQuery.data?.services)
    ? (catalogQuery.data.services as Array<Record<string, unknown>>)
    : [];
  const modelProfiles = modelsQuery.data ?? [];
  const defaultSchemeId = Number(
    catalogQuery.data?.default_id ??
      catalogQuery.data?.default_scheme_id ??
      schemes.find((s) => Boolean(s.is_default))?.id ??
      0,
  );
  const defaultScheme = schemes.find((s) => Number(s.id) === defaultSchemeId);
  const activeScheme =
    schemes.find((s) => Number(s.id) === selectedSchemeId) ??
    defaultScheme ??
    schemes[0] ??
    null;

  function openNewSchemeModal(sourceScheme?: Record<string, unknown>) {
    setErrorMsg(null);
    if (sourceScheme) {
      const sid = Number(sourceScheme.id);
      const doc = (sourceScheme.document ?? {}) as Record<string, unknown>;
      setBasisId(sid);
      setSchemeName(`${String(sourceScheme.name ?? `方案 #${sid}`)} (副本)`);
      const docSteps = Array.isArray(doc.steps)
        ? (doc.steps as StepType[])
        : (['skills', 'read_file'] as StepType[]);
      setSteps(docSteps.length > 0 ? docSteps : ['read_file']);
      setSelectedSkillIds(
        Array.isArray(doc.skill_ids) ? (doc.skill_ids as number[]) : [],
      );
      const docFiles = Array.isArray(doc.files)
        ? (doc.files as Array<Record<string, unknown>>)
        : [];
      setFileRules(
        docFiles.slice(0, 3).map((f, idx) => ({
          uid: `f-${idx}-${String(f.path ?? '')}`,
          pattern: String(f.pattern ?? '**/*'),
          path: String(f.path ?? ''),
          lines: f.lines != null ? String(f.lines) : '120',
        })),
      );
      const docMcp = doc.mcp as Record<string, unknown> | null | undefined;
      if (docMcp && typeof docMcp === 'object') {
        setMcpServiceId(
          docMcp.service_id != null ? String(docMcp.service_id) : '',
        );
        setMcpTool(String(docMcp.tool ?? ''));
        setMcpPattern(String(docMcp.pattern ?? '**/*'));
        setMcpQuery(String(docMcp.query ?? ''));
        setMcpArgument(String(docMcp.argument ?? 'query'));
        setMcpFailure(docMcp.failure === 'stop' ? 'stop' : 'continue');
      } else {
        setMcpServiceId('');
        setMcpTool('');
        setMcpPattern('**/*');
        setMcpQuery('');
        setMcpArgument('query');
        setMcpFailure('continue');
      }
    } else {
      setBasisId(null);
      setSchemeName('');
      setSteps(['skills', 'read_file']);
      setSelectedSkillIds([]);
      setFileRules([]);
      setMcpServiceId('');
      setMcpTool('');
      setMcpPattern('**/*');
      setMcpQuery('');
      setMcpArgument('query');
      setMcpFailure('continue');
    }
    setCreateOpen(true);
  }

  function toggleStep(step: StepType) {
    setSteps((prev) =>
      prev.includes(step)
        ? prev.length > 1
          ? prev.filter((item) => item !== step)
          : prev
        : [...prev, step],
    );
  }

  function moveStep(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= steps.length) return;
    setSteps((prev) => {
      const next = [...prev];
      const a = next[index];
      const b = next[target];
      if (!a || !b) return prev;
      next[index] = b;
      next[target] = a;
      return next;
    });
  }

  async function handleCreateScheme(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    const filesPayload: FileLookup[] = fileRules
      .filter((f) => f.pattern.trim() && f.path.trim())
      .slice(0, 3)
      .map((f) => ({
        pattern: f.pattern.trim(),
        path: f.path.trim(),
        ...(f.lines ? { lines: Number(f.lines) } : {}),
      }));
    let mcpPayload: McpLookup | null = null;
    if (steps.includes('mcp') && mcpServiceId && mcpTool.trim()) {
      mcpPayload = {
        service_id: Number(mcpServiceId),
        tool: mcpTool.trim(),
        pattern: mcpPattern.trim() || '**/*',
        query: mcpQuery.trim() || '规范检索',
        argument: mcpArgument.trim() || 'query',
        failure: mcpFailure,
      };
    }
    try {
      await createScheme.mutateAsync({
        name: schemeName.trim(),
        ...(basisId ? { basis_id: basisId } : {}),
        steps,
        skill_ids: selectedSkillIds,
        files: filesPayload,
        mcp: mcpPayload,
      });
      setCreateOpen(false);
      setNotice('已创建新的不可变评审方案版本');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '创建评审方案失败');
    }
  }

  async function handlePreviewSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!trialSchemeId || !/^\d+$/.test(trialJobId.trim())) return;
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await previewJob.mutateAsync({
        schemeId: trialSchemeId,
        jobId: Number(trialJobId.trim()),
      });
      setPreviewResult((res ?? null) as Record<string, unknown> | null);
      setNotice(
        `已完成方案 #${trialSchemeId} 在任务 #${trialJobId} 的命中预览`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '发起试跑预览失败');
    }
  }

  async function handleCreateTrialComparison() {
    if (!trialSchemeId || !/^\d+$/.test(trialJobId.trim())) return;
    setNotice(null);
    setErrorMsg(null);
    const jobNum = Number(trialJobId.trim());
    try {
      const res = await createTrial.mutateAsync({
        jobId: jobNum,
        schemeId: trialSchemeId,
      });
      const comparisonId = Number(res?.id ?? res?.comparison_id ?? 0);
      setTrialSchemeId(null);
      if (comparisonId > 0) {
        router.push(`/jobs/${jobNum}?agent_comparison=${comparisonId}`);
      } else {
        router.push(`/jobs/${jobNum}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '创建试跑对比失败');
    }
  }

  async function handleSaveShadow(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    const shadowLimit = Math.max(0, Number(dailyShadowTokens) || 0);
    const evoLimit = Math.max(0, Number(dailyEvoTokens) || 0);
    try {
      await saveShadow.mutateAsync({
        auto_shadow_enabled: autoShadow,
        auto_publish_enabled: autoPublish,
        auto_rollback_enabled: autoRollback,
        daily_shadow_token_limit: shadowLimit,
        daily_evolution_token_limit: evoLimit,
        evolution_schedule_time: scheduleTime.trim() || '03:00',
        shadow_concurrency: Math.max(1, Number(shadowConcurrency) || 2),
        default_shadow_model_profile_id: shadowModelId
          ? Number(shadowModelId)
          : null,
        judge_model_profile_id: judgeModelId ? Number(judgeModelId) : null,
        evolution_model_profile_id: evoModelId ? Number(evoModelId) : null,
        page_lines: Math.max(20, Number(pageLines) || 120),
        max_reads: Math.max(1, Number(maxReads) || 12),
        max_output_tokens: Math.max(512, Number(maxOutputTokens) || 4096),
        timeout_seconds: Math.max(30, Number(timeoutSeconds) || 180),
        version: shadowVersion,
      });
      setNotice('全局影子对比与自动进化设置已保存');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存影子设置失败');
    }
  }

  const shadowUsedToday = Number(
    shadowQuery.data?.today_shadow_tokens ??
      shadowQuery.data?.shadow_tokens_used_today ??
      0,
  );
  const evoUsedToday = Number(
    shadowQuery.data?.today_evolution_tokens ??
      shadowQuery.data?.evolution_tokens_used_today ??
      0,
  );
  const previewHits = Array.isArray(previewResult?.files)
    ? (previewResult.files as Array<Record<string, unknown>>)
    : Array.isArray(previewResult?.matches)
      ? (previewResult.matches as Array<Record<string, unknown>>)
      : [];

  return (
    <div className="space-y-4">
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

      {/* 顶部 3 张状态与预算 KPI 卡片 */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Card>
          <CardContent className="pt-4">
            <div className="text-xs text-muted">当前平台默认方案</div>
            <div className="mt-1 text-base font-semibold text-foreground">
              {defaultScheme
                ? `#${String(defaultScheme.id)} ${String(defaultScheme.name ?? '')}`
                : '未设置默认方案'}
            </div>
            <div className="mt-0.5 text-[11px] text-muted">
              共 {schemes.length} 个不可变版本 · {skills.length} 个 Skill
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="text-xs text-muted">自动影子对比状态 / 日预算</div>
            <div className="mt-1 flex items-center gap-2">
              <Badge variant={autoShadow ? 'success' : 'secondary'}>
                {autoShadow ? '已开启' : '未开启'}
              </Badge>
              <span className="text-sm font-semibold text-foreground">
                {Number(dailyShadowTokens) === 0
                  ? '不限额'
                  : `${shadowUsedToday.toLocaleString()} / ${Number(dailyShadowTokens).toLocaleString()} tok`}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-muted">
              并发上限：{shadowConcurrency}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="text-xs text-muted">自动进化调度 / 日预算</div>
            <div className="mt-1 flex items-center gap-2">
              <Badge variant={autoPublish ? 'success' : 'secondary'}>
                {autoPublish ? '自动发布' : '人工审批'}
              </Badge>
              <span className="text-sm font-semibold text-foreground">
                {Number(dailyEvoTokens) === 0
                  ? '不限额'
                  : `${evoUsedToday.toLocaleString()} / ${Number(dailyEvoTokens).toLocaleString()} tok`}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-muted">
              每日调度时间：{scheduleTime || '03:00'}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 版本化评审方案列表与结构预览 */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">
            版本化评审方案（{schemes.length}）
          </CardTitle>
          {canEdit ? (
            <Button onClick={() => openNewSchemeModal()} size="sm">
              <Plus className="mr-1 size-3.5" />
              新建方案版本
            </Button>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-4">
          {catalogQuery.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : schemes.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted">
              暂无存量自建 Agent 评审方案。
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>版本 ID</TableHead>
                  <TableHead>方案名称</TableHead>
                  <TableHead>步骤链路</TableHead>
                  <TableHead>发布状态</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {schemes.map((s) => {
                  const id = Number(s.id);
                  const isDefault =
                    id === defaultSchemeId || Boolean(s.is_default);
                  const state =
                    typeof s.state === 'string' && s.state
                      ? s.state
                      : (s.published ?? s.enabled)
                        ? 'published'
                        : 'draft';
                  const published = state === 'published';
                  const isProtected = id === 1 || isDefault;
                  const stateLabel =
                    state === 'published'
                      ? '已发布'
                      : state === 'disabled'
                        ? '已停用'
                        : '草稿';
                  const doc = (s.document ?? {}) as Record<string, unknown>;
                  const docSteps = Array.isArray(doc.steps)
                    ? (doc.steps as string[])
                    : [];
                  const isSelected =
                    activeScheme && Number(activeScheme.id) === id;

                  return (
                    <TableRow
                      className={`cursor-pointer ${isSelected ? 'bg-accent/5' : ''}`}
                      key={id}
                      onClick={() => setSelectedSchemeId(id)}
                    >
                      <TableCell className="font-mono text-xs">#{id}</TableCell>
                      <TableCell>
                        <span className="font-medium text-foreground">
                          {String(s.name ?? `方案 #${id}`)}
                        </span>
                        {isDefault ? (
                          <Badge className="ml-2" variant="success">
                            平台默认
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {docSteps.length > 0 ? (
                            docSteps.map((st) => (
                              <Badge key={st} variant="outline">
                                {st}
                              </Badge>
                            ))
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            state === 'published'
                              ? 'success'
                              : state === 'disabled'
                                ? 'outline'
                                : 'secondary'
                          }
                        >
                          {stateLabel}
                        </Badge>
                      </TableCell>
                      <TableCell
                        className="text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex justify-end gap-1.5">
                          <Button
                            onClick={() => {
                              setTrialSchemeId(id);
                              setPreviewResult(null);
                            }}
                            size="sm"
                            variant="outline"
                          >
                            <Play className="mr-1 size-3" />
                            试跑
                          </Button>
                          {canEdit ? (
                            <>
                              <Button
                                onClick={() => openNewSchemeModal(s)}
                                size="sm"
                                variant="ghost"
                              >
                                <Copy className="mr-1 size-3" />
                                克隆草稿
                              </Button>
                              {!(published && isProtected) ? (
                                <Button
                                  disabled={togglePub.isPending}
                                  onClick={() =>
                                    togglePub.mutate({
                                      schemeId: id,
                                      enabled: !published,
                                    })
                                  }
                                  size="sm"
                                  variant="outline"
                                >
                                  {published ? '停用' : '发布'}
                                </Button>
                              ) : null}
                              {!isDefault && published ? (
                                <Button
                                  disabled={setDefault.isPending}
                                  onClick={() =>
                                    setDefault.mutate({
                                      schemeId: id,
                                      expectedId: defaultSchemeId,
                                    })
                                  }
                                  size="sm"
                                  variant="outline"
                                >
                                  <CheckCircle2 className="mr-1 size-3" />
                                  设为默认
                                </Button>
                              ) : null}
                            </>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}

          {/* 选中方案的配置详情摘要 */}
          {activeScheme ? (
            <div className="space-y-2 rounded-lg border border-border bg-secondary/15 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-foreground">
                  方案 #{String(activeScheme.id)} 编排明细：
                  {String(activeScheme.name ?? '')}
                </span>
                <span className="text-[11px] text-muted">
                  创建人：{String(activeScheme.actor ?? '系统')} ·{' '}
                  {String(activeScheme.created_at ?? '')}
                </span>
              </div>
              {(() => {
                const doc = (activeScheme.document ?? {}) as Record<
                  string,
                  unknown
                >;
                const docSkills = Array.isArray(doc.skill_ids)
                  ? (doc.skill_ids as number[])
                  : [];
                const docFiles = Array.isArray(doc.files)
                  ? (doc.files as Array<Record<string, unknown>>)
                  : [];
                const docMcp = doc.mcp as Record<string, unknown> | null;
                return (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div className="rounded border border-border bg-surface p-2">
                      <div className="text-[11px] text-muted">
                        绑定 Skill ({docSkills.length})
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {docSkills.length === 0 ? (
                          <span className="text-muted">无</span>
                        ) : (
                          docSkills.map((sid) => {
                            const found = skills.find(
                              (sk) => Number(sk.id) === sid,
                            );
                            return (
                              <Badge key={sid} variant="outline">
                                {found ? String(found.name) : `#${sid}`}
                              </Badge>
                            );
                          })
                        )}
                      </div>
                    </div>
                    <div className="rounded border border-border bg-surface p-2">
                      <div className="text-[11px] text-muted">
                        仓内文件规则 ({docFiles.length}/3)
                      </div>
                      <div className="mt-1 space-y-0.5 font-mono text-[11px]">
                        {docFiles.length === 0 ? (
                          <span className="font-sans text-muted">无</span>
                        ) : (
                          docFiles.map((f) => (
                            <div key={`${String(f.pattern)}-${String(f.path)}`}>
                              {String(f.pattern)} → {String(f.path)}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                    <div className="rounded border border-border bg-surface p-2">
                      <div className="text-[11px] text-muted">MCP 检索工具</div>
                      <div className="mt-1 text-[11px]">
                        {docMcp ? (
                          <span>
                            服务 #{String(docMcp.service_id)} ·{' '}
                            <code>{String(docMcp.tool)}</code> (
                            {String(docMcp.failure ?? 'continue')})
                          </span>
                        ) : (
                          <span className="text-muted">未配置</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* 完整全局影子对比与自动进化设置 */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">
            全局影子对比与自动进化设置
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form className="space-y-4 text-xs" onSubmit={handleSaveShadow}>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-1.5">
                <input
                  checked={autoShadow}
                  disabled={!canEdit}
                  onChange={(e) => setAutoShadow(e.target.checked)}
                  type="checkbox"
                />
                开启自动影子对比抽样
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  checked={autoPublish}
                  disabled={!canEdit}
                  onChange={(e) => setAutoPublish(e.target.checked)}
                  type="checkbox"
                />
                进化回归达标后自动发布新方案
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  checked={autoRollback}
                  disabled={!canEdit}
                  onChange={(e) => setAutoRollback(e.target.checked)}
                  type="checkbox"
                />
                指标回退时自动回滚
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1">
                <label className="text-muted" htmlFor="shadow-token-limit">
                  每日影子 Token 上限（0 为不限）
                </label>
                <Input
                  disabled={!canEdit}
                  id="shadow-token-limit"
                  min={0}
                  onChange={(e) => setDailyShadowTokens(e.target.value)}
                  type="number"
                  value={dailyShadowTokens}
                />
              </div>
              <div className="space-y-1">
                <label className="text-muted" htmlFor="evo-token-limit">
                  每日进化 Token 上限（0 为不限）
                </label>
                <Input
                  disabled={!canEdit}
                  id="evo-token-limit"
                  min={0}
                  onChange={(e) => setDailyEvoTokens(e.target.value)}
                  type="number"
                  value={dailyEvoTokens}
                />
              </div>
              <div className="space-y-1">
                <label className="text-muted" htmlFor="evo-schedule">
                  每日自动进化时间 (HH:mm)
                </label>
                <Input
                  disabled={!canEdit}
                  id="evo-schedule"
                  onChange={(e) => setScheduleTime(e.target.value)}
                  placeholder="03:00"
                  value={scheduleTime}
                />
              </div>
              <div className="space-y-1">
                <label className="text-muted" htmlFor="shadow-concurrency">
                  影子对比并发数
                </label>
                <Input
                  disabled={!canEdit}
                  id="shadow-concurrency"
                  min={1}
                  onChange={(e) => setShadowConcurrency(e.target.value)}
                  type="number"
                  value={shadowConcurrency}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-muted" htmlFor="shadow-model-select">
                  默认影子评审模型
                </label>
                <select
                  className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
                  disabled={!canEdit}
                  id="shadow-model-select"
                  onChange={(e) => setShadowModelId(e.target.value)}
                  value={shadowModelId}
                >
                  <option value="">跟随平台默认模型</option>
                  {modelProfiles.map((m) => (
                    <option key={String(m.id)} value={String(m.id)}>
                      {String(m.name ?? m.model ?? `#${String(m.id)}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-muted" htmlFor="judge-model-select">
                  语义仲裁模型 (Judge)
                </label>
                <select
                  className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
                  disabled={!canEdit}
                  id="judge-model-select"
                  onChange={(e) => setJudgeModelId(e.target.value)}
                  value={judgeModelId}
                >
                  <option value="">跟随平台默认模型</option>
                  {modelProfiles.map((m) => (
                    <option key={String(m.id)} value={String(m.id)}>
                      {String(m.name ?? m.model ?? `#${String(m.id)}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-muted" htmlFor="evo-model-select">
                  自动进化生成模型
                </label>
                <select
                  className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
                  disabled={!canEdit}
                  id="evo-model-select"
                  onChange={(e) => setEvoModelId(e.target.value)}
                  value={evoModelId}
                >
                  <option value="">跟随平台默认模型</option>
                  {modelProfiles.map((m) => (
                    <option key={String(m.id)} value={String(m.id)}>
                      {String(m.name ?? m.model ?? `#${String(m.id)}`)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="space-y-1">
                <label className="text-muted" htmlFor="agent-page-lines">
                  单次读文件行数 (page_lines)
                </label>
                <Input
                  disabled={!canEdit}
                  id="agent-page-lines"
                  min={20}
                  onChange={(e) => setPageLines(e.target.value)}
                  type="number"
                  value={pageLines}
                />
              </div>
              <div className="space-y-1">
                <label className="text-muted" htmlFor="agent-max-reads">
                  最大读取次数 (max_reads)
                </label>
                <Input
                  disabled={!canEdit}
                  id="agent-max-reads"
                  min={1}
                  onChange={(e) => setMaxReads(e.target.value)}
                  type="number"
                  value={maxReads}
                />
              </div>
              <div className="space-y-1">
                <label className="text-muted" htmlFor="agent-max-output">
                  最大输出 Token
                </label>
                <Input
                  disabled={!canEdit}
                  id="agent-max-output"
                  min={512}
                  onChange={(e) => setMaxOutputTokens(e.target.value)}
                  type="number"
                  value={maxOutputTokens}
                />
              </div>
              <div className="space-y-1">
                <label className="text-muted" htmlFor="agent-timeout">
                  单次超时（秒）
                </label>
                <Input
                  disabled={!canEdit}
                  id="agent-timeout"
                  min={30}
                  onChange={(e) => setTimeoutSeconds(e.target.value)}
                  type="number"
                  value={timeoutSeconds}
                />
              </div>
            </div>

            {canEdit ? (
              <Button disabled={saveShadow.isPending} size="sm" type="submit">
                <Save className="mr-1.5 size-3.5" />
                保存影子与执行设置
              </Button>
            ) : null}
          </form>
        </CardContent>
      </Card>

      {/* 新建/克隆方案版本弹窗（完整步骤顺序 + Skill + files 规则 + MCP 检索） */}
      <Dialog onOpenChange={setCreateOpen} open={createOpen}>
        <DialogContent className="max-h-[86vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {basisId
                ? `基于方案 #${basisId} 克隆新版本`
                : '新建不可变评审方案版本'}
            </DialogTitle>
            <DialogDescription>
              编排执行步骤顺序、绑定 Skill 版本、配置仓内文件读取规则（最多 3
              条）与 MCP 检索工具。
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4 text-xs" onSubmit={handleCreateScheme}>
            <div className="space-y-1">
              <label className="font-medium" htmlFor="scheme-name-input">
                方案名称
              </label>
              <Input
                id="scheme-name-input"
                onChange={(e) => setSchemeName(e.target.value)}
                placeholder="例如：安全与并发增强 v2"
                required
                value={schemeName}
              />
            </div>

            {/* 步骤编排与上下排序 */}
            <div className="space-y-2 rounded-lg border border-border bg-secondary/15 p-3">
              <div className="font-medium text-foreground">
                执行步骤链路（支持开关与排序）
              </div>
              <div className="flex flex-wrap gap-2">
                {(['skills', 'read_file', 'mcp'] as const).map((step) => (
                  <label className="flex items-center gap-1" key={step}>
                    <input
                      checked={steps.includes(step)}
                      onChange={() => toggleStep(step)}
                      type="checkbox"
                    />
                    {STEP_LABELS[step]}
                  </label>
                ))}
              </div>
              <div className="space-y-1 pt-1">
                {steps.map((step, idx) => (
                  <div
                    className="flex items-center justify-between rounded border border-border bg-surface px-2.5 py-1.5"
                    key={step}
                  >
                    <span>
                      步骤 {idx + 1}：{STEP_LABELS[step]}
                    </span>
                    <div className="flex gap-1">
                      <Button
                        aria-label={`上移步骤 ${step}`}
                        disabled={idx === 0}
                        onClick={() => moveStep(idx, -1)}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        <ArrowUp className="size-3" />
                      </Button>
                      <Button
                        aria-label={`下移步骤 ${step}`}
                        disabled={idx === steps.length - 1}
                        onClick={() => moveStep(idx, 1)}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        <ArrowDown className="size-3" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Skill 选择 */}
            {skills.length > 0 ? (
              <div className="space-y-1">
                <div className="font-medium text-foreground">
                  绑定 Skill 版本（已选 {selectedSkillIds.length}）
                </div>
                <div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto rounded-lg border border-border p-2.5">
                  {skills.map((sk) => {
                    const sid = Number(sk.id);
                    const checked = selectedSkillIds.includes(sid);
                    return (
                      <label className="flex items-center gap-1" key={sid}>
                        <input
                          checked={checked}
                          onChange={(e) =>
                            setSelectedSkillIds((prev) =>
                              e.target.checked
                                ? [...prev, sid]
                                : prev.filter((item) => item !== sid),
                            )
                          }
                          type="checkbox"
                        />
                        #{sid} {String(sk.name ?? `Skill #${sid}`)}
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* 仓内文件 lookup 规则（最多 3 条） */}
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">
                  仓内上下文文件读取规则（{fileRules.length}/3）
                </span>
                <Button
                  disabled={fileRules.length >= 3}
                  onClick={() =>
                    setFileRules((prev) => [
                      ...prev,
                      {
                        uid: `fr-${Date.now()}-${prev.length}`,
                        pattern: '**/*.ts',
                        path: 'AGENTS.md',
                        lines: '120',
                      },
                    ])
                  }
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Plus className="mr-1 size-3" />
                  添加文件规则
                </Button>
              </div>
              {fileRules.map((fr) => (
                <div
                  className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_80px_auto]"
                  key={fr.uid}
                >
                  <Input
                    aria-label="命中变更 Glob"
                    onChange={(e) =>
                      setFileRules((prev) =>
                        prev.map((row) =>
                          row.uid === fr.uid
                            ? { ...row, pattern: e.target.value }
                            : row,
                        ),
                      )
                    }
                    placeholder="变更路径 Glob"
                    value={fr.pattern}
                  />
                  <Input
                    aria-label="读取仓内文件路径"
                    onChange={(e) =>
                      setFileRules((prev) =>
                        prev.map((row) =>
                          row.uid === fr.uid
                            ? { ...row, path: e.target.value }
                            : row,
                        ),
                      )
                    }
                    placeholder="要读取的文件路径"
                    value={fr.path}
                  />
                  <Input
                    aria-label="最大读取行数"
                    onChange={(e) =>
                      setFileRules((prev) =>
                        prev.map((row) =>
                          row.uid === fr.uid
                            ? { ...row, lines: e.target.value }
                            : row,
                        ),
                      )
                    }
                    placeholder="行数"
                    type="number"
                    value={fr.lines}
                  />
                  <Button
                    aria-label="移除文件规则"
                    onClick={() =>
                      setFileRules((prev) =>
                        prev.filter((row) => row.uid !== fr.uid),
                      )
                    }
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    <Trash2 className="size-3.5 text-danger" />
                  </Button>
                </div>
              ))}
            </div>

            {/* MCP 检索配置 */}
            {steps.includes('mcp') ? (
              <div className="space-y-2 rounded-lg border border-border p-3">
                <div className="font-medium text-foreground">
                  MCP 外部规范检索配置
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <select
                    aria-label="选择 MCP 服务"
                    className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
                    onChange={(e) => setMcpServiceId(e.target.value)}
                    value={mcpServiceId}
                  >
                    <option value="">选择 MCP 服务</option>
                    {services.map((svc) => (
                      <option key={String(svc.id)} value={String(svc.id)}>
                        {String(svc.name ?? `MCP #${String(svc.id)}`)}
                      </option>
                    ))}
                  </select>
                  <Input
                    aria-label="MCP 工具名称"
                    onChange={(e) => setMcpTool(e.target.value)}
                    placeholder="已发现的 Tool 名称"
                    value={mcpTool}
                  />
                  <Input
                    aria-label="MCP 触发 Glob"
                    onChange={(e) => setMcpPattern(e.target.value)}
                    placeholder="触发文件路径 Glob，如 **/*"
                    value={mcpPattern}
                  />
                  <Input
                    aria-label="MCP 检索模板"
                    onChange={(e) => setMcpQuery(e.target.value)}
                    placeholder="检索查询语句"
                    value={mcpQuery}
                  />
                  <Input
                    aria-label="MCP 参数字段名"
                    onChange={(e) => setMcpArgument(e.target.value)}
                    placeholder="参数名（默认 query）"
                    value={mcpArgument}
                  />
                  <select
                    aria-label="MCP 失败策略"
                    className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
                    onChange={(e) =>
                      setMcpFailure(
                        e.target.value === 'stop' ? 'stop' : 'continue',
                      )
                    }
                    value={mcpFailure}
                  >
                    <option value="continue">失败时继续评审 (continue)</option>
                    <option value="stop">失败时中止评审 (stop)</option>
                  </select>
                </div>
              </div>
            ) : null}

            <DialogFooter>
              <Button
                onClick={() => setCreateOpen(false)}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={createScheme.isPending} type="submit">
                创建方案
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 历史任务预览命中与试跑对比弹窗 */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setTrialSchemeId(null);
        }}
        open={trialSchemeId !== null}
      >
        <DialogContent className="max-h-[84vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>方案 #{trialSchemeId} 命中预览与历史试跑</DialogTitle>
            <DialogDescription>
              输入历史评审任务 ID：可先预览命中的文件与
              Skill，或直接发起真实双评审对照并跳转对比工作区。
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={handlePreviewSubmit}
          >
            <Input
              aria-label="历史任务 ID"
              className="flex-1"
              onChange={(e) => setTrialJobId(e.target.value)}
              placeholder="输入历史任务 ID，如 99"
              type="number"
              value={trialJobId}
            />
            <Button
              disabled={previewJob.isPending || !trialJobId.trim()}
              size="sm"
              type="submit"
              variant="outline"
            >
              预览命中文件
            </Button>
            <Button
              disabled={createTrial.isPending || !trialJobId.trim()}
              onClick={() => void handleCreateTrialComparison()}
              size="sm"
              type="button"
            >
              <Play className="mr-1 size-3" />
              发起试跑对比
            </Button>
          </form>

          {previewHits.length > 0 ? (
            <div className="space-y-1.5 text-xs">
              <div className="font-semibold text-foreground">
                命中文件与能力明细（{previewHits.length}）
              </div>
              <div className="max-h-48 overflow-auto rounded-lg border border-border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>变更文件</TableHead>
                      <TableHead>命中 Skill / 文件规则</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {previewHits.map((row) => (
                      <TableRow key={String(row.path ?? row.file ?? '')}>
                        <TableCell className="font-mono text-[11px]">
                          {String(row.path ?? row.file ?? '—')}
                        </TableCell>
                        <TableCell className="text-[11px] text-muted">
                          {Array.isArray(row.skills)
                            ? (row.skills as string[]).join(', ')
                            : String(row.matched ?? row.reason ?? '已命中')}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          ) : null}

          <div className="space-y-1.5 text-xs">
            <div className="font-semibold text-foreground">近期试跑记录</div>
            <div className="max-h-48 space-y-1.5 overflow-y-auto">
              {(trialsQuery.data ?? []).length === 0 ? (
                <p className="text-muted">暂无历史试跑记录。</p>
              ) : (
                (trialsQuery.data ?? []).map((t) => {
                  const jobIdVal = Number(t.job_id ?? 0);
                  const compIdVal = Number(t.comparison_id ?? t.id ?? 0);
                  return (
                    <div
                      className="flex items-center justify-between rounded border border-border px-2.5 py-1.5"
                      key={String(t.id ?? t.job_id)}
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono">任务 #{jobIdVal}</span>
                        <Badge variant="outline">
                          {String(t.status ?? 'queued')}
                        </Badge>
                      </div>
                      {jobIdVal > 0 ? (
                        <Link
                          className="inline-flex items-center gap-1 text-accent hover:underline"
                          href={
                            compIdVal > 0
                              ? `/jobs/${jobIdVal}?agent_comparison=${compIdVal}`
                              : `/jobs/${jobIdVal}`
                          }
                        >
                          查看对比 <ExternalLink className="size-3" />
                        </Link>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
