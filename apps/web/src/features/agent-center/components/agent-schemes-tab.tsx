'use client';

import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Play, Plus, Save } from 'lucide-react';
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
import {
  useCreateAgentSchemeMutation,
  usePreviewSchemeOnJobMutation,
  useSaveShadowSettingsMutation,
  useSetDefaultSchemeMutation,
  useToggleSchemePublicationMutation,
} from '../api/mutations';
import {
  agentCatalogQuery,
  agentSchemeTrialsQuery,
  agentShadowSettingsQuery,
} from '../api/queries';

/** Tab 1: 存量自建 Agent 评审方案、历史任务试跑与全局影子设置。 */
export function AgentSchemesTab({ canEdit }: { canEdit: boolean }) {
  const catalogQuery = useQuery(agentCatalogQuery());
  const shadowQuery = useQuery(agentShadowSettingsQuery());

  const createScheme = useCreateAgentSchemeMutation();
  const togglePub = useToggleSchemePublicationMutation();
  const setDefault = useSetDefaultSchemeMutation();
  const previewJob = usePreviewSchemeOnJobMutation();
  const saveShadow = useSaveShadowSettingsMutation();

  const [createOpen, setCreateOpen] = useState(false);
  const [schemeName, setSchemeName] = useState('');
  const [selectedSkillIds, setSelectedSkillIds] = useState<number[]>([]);
  const [trialSchemeId, setTrialSchemeId] = useState<number | null>(null);
  const [trialJobId, setTrialJobId] = useState('');

  // 全局影子与自动进化设置
  const [autoShadow, setAutoShadow] = useState(false);
  const [autoPublish, setAutoPublish] = useState(false);
  const [autoRollback, setAutoRollback] = useState(true);
  const [dailyShadowTokens, setDailyShadowTokens] = useState('500000');
  const [dailyEvoTokens, setDailyEvoTokens] = useState('300000');
  const [scheduleTime, setScheduleTime] = useState('03:00');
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
    setDailyShadowTokens(String(cfg.daily_shadow_token_limit ?? 500000));
    setDailyEvoTokens(String(cfg.daily_evolution_token_limit ?? 300000));
    setScheduleTime(String(cfg.evolution_schedule_time ?? '03:00'));
    setShadowVersion(Number(cfg.version ?? 0));
  }, [shadowQuery.data]);

  const schemes = Array.isArray(catalogQuery.data?.schemes)
    ? (catalogQuery.data.schemes as Array<Record<string, unknown>>)
    : [];
  const skills = Array.isArray(catalogQuery.data?.skills)
    ? (catalogQuery.data.skills as Array<Record<string, unknown>>)
    : [];
  const defaultSchemeId = Number(
    catalogQuery.data?.default_id ??
      catalogQuery.data?.default_scheme_id ??
      schemes.find((s) => Boolean(s.is_default))?.id ??
      0,
  );

  async function handleCreateScheme(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    try {
      await createScheme.mutateAsync({
        name: schemeName.trim(),
        skill_ids: selectedSkillIds,
        steps:
          selectedSkillIds.length > 0 ? ['skills', 'read_file'] : ['read_file'],
      });
      setSchemeName('');
      setSelectedSkillIds([]);
      setCreateOpen(false);
      setNotice('已创建新的不可变评审方案版本');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '创建评审方案失败');
    }
  }

  async function handleTrialSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!trialSchemeId || !/^\d+$/.test(trialJobId.trim())) return;
    setNotice(null);
    setErrorMsg(null);
    try {
      await previewJob.mutateAsync({
        schemeId: trialSchemeId,
        jobId: Number(trialJobId.trim()),
      });
      setTrialJobId('');
      setNotice(`已触发方案 #${trialSchemeId} 在历史任务上的试跑预览`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '发起试跑预览失败');
    }
  }

  async function handleSaveShadow(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    try {
      await saveShadow.mutateAsync({
        auto_shadow_enabled: autoShadow,
        auto_publish_enabled: autoPublish,
        auto_rollback_enabled: autoRollback,
        daily_shadow_token_limit: Math.max(
          10000,
          Number(dailyShadowTokens) || 500000,
        ),
        daily_evolution_token_limit: Math.max(
          10000,
          Number(dailyEvoTokens) || 300000,
        ),
        evolution_schedule_time: scheduleTime.trim() || '03:00',
        version: shadowVersion,
      });
      setNotice('全局影子对比与自动进化设置已保存');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存影子设置失败');
    }
  }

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

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">
            版本化评审方案（{schemes.length}）
          </CardTitle>
          {canEdit ? (
            <Button onClick={() => setCreateOpen(true)} size="sm">
              <Plus className="mr-1 size-3.5" />
              新建方案版本
            </Button>
          ) : null}
        </CardHeader>
        <CardContent>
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
                  return (
                    <TableRow key={id}>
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
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            onClick={() => setTrialSchemeId(id)}
                            size="sm"
                            variant="outline"
                          >
                            <Play className="mr-1 size-3" />
                            试跑
                          </Button>
                          {canEdit ? (
                            <>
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
        </CardContent>
      </Card>

      {/* 全局影子与自动进化设置 */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">
            全局影子对比与自动进化设置
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form className="space-y-3 text-xs" onSubmit={handleSaveShadow}>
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
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-muted" htmlFor="shadow-token-limit">
                  每日影子 Token 上限
                </label>
                <Input
                  disabled={!canEdit}
                  id="shadow-token-limit"
                  onChange={(e) => setDailyShadowTokens(e.target.value)}
                  type="number"
                  value={dailyShadowTokens}
                />
              </div>
              <div className="space-y-1">
                <label className="text-muted" htmlFor="evo-token-limit">
                  每日进化 Token 上限
                </label>
                <Input
                  disabled={!canEdit}
                  id="evo-token-limit"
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
            </div>
            {canEdit ? (
              <Button disabled={saveShadow.isPending} size="sm" type="submit">
                <Save className="mr-1.5 size-3.5" />
                保存影子设置
              </Button>
            ) : null}
          </form>
        </CardContent>
      </Card>

      {/* 新建方案版本弹窗 */}
      <Dialog onOpenChange={setCreateOpen} open={createOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建不可变评审方案版本</DialogTitle>
            <DialogDescription>
              组装所需 Skill 版本生成新方案，发布后可作为全局或项目试点方案。
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3 text-xs" onSubmit={handleCreateScheme}>
            <Input
              aria-label="方案名称"
              onChange={(e) => setSchemeName(e.target.value)}
              placeholder="例如：安全与并发增强 v2"
              required
              value={schemeName}
            />
            {skills.length > 0 ? (
              <div className="space-y-1">
                <div className="font-medium text-foreground">
                  绑定 Skill 版本
                </div>
                <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto rounded-lg border border-border p-2">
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
                        {String(sk.name ?? `Skill #${sid}`)}
                      </label>
                    );
                  })}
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

      {/* 历史任务试跑预览弹窗 */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setTrialSchemeId(null);
        }}
        open={trialSchemeId !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>方案 #{trialSchemeId} 历史任务试跑</DialogTitle>
            <DialogDescription>
              输入已有固定差异范围的历史任务 ID 发起非侵入式试跑对照。
            </DialogDescription>
          </DialogHeader>
          <form className="flex gap-2" onSubmit={handleTrialSubmit}>
            <Input
              aria-label="历史任务 ID"
              onChange={(e) => setTrialJobId(e.target.value)}
              placeholder="输入历史任务 ID，如 99"
              type="number"
              value={trialJobId}
            />
            <Button disabled={previewJob.isPending} size="sm" type="submit">
              发起试跑
            </Button>
          </form>
          <div className="max-h-48 space-y-1.5 overflow-y-auto text-xs">
            {(trialsQuery.data ?? []).map((t) => (
              <div
                className="flex items-center justify-between rounded border border-border px-2.5 py-1.5"
                key={String(t.id ?? t.job_id)}
              >
                <span>任务 #{String(t.job_id ?? '—')}</span>
                <Badge variant="outline">{String(t.status ?? 'queued')}</Badge>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
