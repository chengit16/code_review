'use client';

import { useQuery } from '@tanstack/react-query';
import { Activity, KeyRound, RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CopyButton } from '@/components/shared/copy-button';
import { useUnsavedChangesGuard } from '@/components/shared/unsaved-changes-guard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { legacyFetchNoStoreJson } from '@/lib/legacy-api';
import {
  useEnqueueConnectionCheckMutation,
  useRotateWebhookTokenMutation,
  useSaveRepositoryAgentSettingsMutation,
  useSaveRepositoryGitlabGateMutation,
  useSaveRepositoryGitlabPublicationMutation,
  useSaveRepositoryLimitsMutation,
  useSaveRepositoryNotificationPolicyMutation,
  useSaveRepositoryPremergeMutation,
  useUpdateRepositoryMutation,
} from '../api/mutations';
import {
  repositoryAgentSettingsQuery,
  repositoryConnectionChecksQuery,
  repositoryGitlabGateQuery,
  repositoryGitlabPublicationQuery,
  repositoryLimitsQuery,
  repositoryPremergeQuery,
} from '../api/queries';
import type { RepositoryItem } from '../schema';

export type RepoConfigSection =
  'basic' | 'review' | 'agent' | 'publish' | 'diagnostics';

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;

/** 项目 5 标签配置抽屉：基础接入、评审参数、自建 Agent、结果发布与接入诊断，含未保存离开守卫。 */
export function RepositoryConfigSheet({
  repository,
  section,
  onSectionChange,
  onOpenChange,
  webhookCallbackUrl,
  canEdit,
}: {
  repository: RepositoryItem | null;
  section: RepoConfigSection;
  onSectionChange: (next: RepoConfigSection) => void;
  onOpenChange: (open: boolean) => void;
  webhookCallbackUrl: string;
  canEdit: boolean;
}) {
  const repoId = repository?.id ?? 0;
  const open = repository !== null;

  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // 基础接入
  const [name, setName] = useState('');
  const [gitlabUrl, setGitlabUrl] = useState('');
  const [gitlabToken, setGitlabToken] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [enableMrs, setEnableMrs] = useState(true);
  const [enablePushes, setEnablePushes] = useState(false);
  const [webhookToken, setWebhookToken] = useState<string | null>(null);
  const [tokenLoading, setTokenLoading] = useState(false);

  // 评审参数 & Premerge
  const [maxFiles, setMaxFiles] = useState('');
  const [maxTokens, setMaxTokens] = useState('');
  const [timeoutSec, setTimeoutSec] = useState('');
  const [newlineFilter, setNewlineFilter] = useState(true);
  const [premergeEnabled, setPremergeEnabled] = useState(false);
  const [premergeDesc, setPremergeDesc] = useState(true);

  // 自建 Agent
  const [agentEnabled, setAgentEnabled] = useState(false);
  const [shadowExcluded, setShadowExcluded] = useState(false);
  const [agentVersion, setAgentVersion] = useState(0);

  // 结果发布
  const [gateEnabled, setGateEnabled] = useState(false);
  const [gateSummary, setGateSummary] = useState(true);
  const [gateSeverities, setGateSeverities] = useState<
    Array<'critical' | 'high' | 'medium' | 'low'>
  >(['critical', 'high']);
  const [pubEnabled, setPubEnabled] = useState(false);
  const [pubMinSeverity, setPubMinSeverity] = useState<
    'critical' | 'high' | 'medium' | 'low'
  >('high');
  const [notifyMinSeverity, setNotifyMinSeverity] = useState<
    'critical' | 'high' | 'medium' | 'low'
  >('medium');

  useUnsavedChangesGuard(open && dirty);

  const limitsQuery = useQuery({
    ...repositoryLimitsQuery(repoId),
    enabled: open && repoId > 0,
  });
  const premergeQuery = useQuery({
    ...repositoryPremergeQuery(repoId),
    enabled: open && repoId > 0,
  });
  const gateQuery = useQuery({
    ...repositoryGitlabGateQuery(repoId),
    enabled: open && repoId > 0,
  });
  const pubQuery = useQuery({
    ...repositoryGitlabPublicationQuery(repoId),
    enabled: open && repoId > 0,
  });
  const agentQuery = useQuery({
    ...repositoryAgentSettingsQuery(repoId),
    enabled: open && repoId > 0,
  });
  const checksQuery = useQuery({
    ...repositoryConnectionChecksQuery(repoId),
    enabled: open && repoId > 0 && section === 'diagnostics',
  });

  const updateRepo = useUpdateRepositoryMutation();
  const rotateToken = useRotateWebhookTokenMutation();
  const saveLimits = useSaveRepositoryLimitsMutation();
  const savePremerge = useSaveRepositoryPremergeMutation();
  const saveGate = useSaveRepositoryGitlabGateMutation();
  const savePub = useSaveRepositoryGitlabPublicationMutation();
  const saveNotify = useSaveRepositoryNotificationPolicyMutation();
  const saveAgent = useSaveRepositoryAgentSettingsMutation();
  const runCheck = useEnqueueConnectionCheckMutation();

  useEffect(() => {
    if (!repository) return;
    setName(repository.name ?? '');
    setGitlabUrl(String(repository.gitlab_url ?? ''));
    setGitlabToken('');
    setEnabled(repository.enabled !== false);
    setEnableMrs(repository.enable_merge_requests !== false);
    setEnablePushes(Boolean(repository.enable_default_branch_pushes));
    setWebhookToken(null);
    setDirty(false);
    setNotice(null);
    setErrorMsg(null);
  }, [repository]);

  useEffect(() => {
    if (!limitsQuery.data) return;
    setMaxFiles(
      limitsQuery.data.max_files != null
        ? String(limitsQuery.data.max_files)
        : '',
    );
    setMaxTokens(
      limitsQuery.data.max_tokens_budget != null
        ? String(limitsQuery.data.max_tokens_budget)
        : '',
    );
    setTimeoutSec(
      limitsQuery.data.timeout_seconds != null
        ? String(limitsQuery.data.timeout_seconds)
        : '',
    );
    setNewlineFilter(limitsQuery.data.newline_filter_enabled !== false);
  }, [limitsQuery.data]);

  useEffect(() => {
    if (!premergeQuery.data) return;
    setPremergeEnabled(Boolean(premergeQuery.data.enabled));
    setPremergeDesc(premergeQuery.data.include_description !== false);
  }, [premergeQuery.data]);

  useEffect(() => {
    if (!gateQuery.data) return;
    setGateEnabled(Boolean(gateQuery.data.enabled));
    setGateSummary(gateQuery.data.summary_comment_enabled !== false);
    if (Array.isArray(gateQuery.data.block_severities)) {
      setGateSeverities(
        gateQuery.data.block_severities as Array<
          'critical' | 'high' | 'medium' | 'low'
        >,
      );
    }
  }, [gateQuery.data]);

  useEffect(() => {
    if (!pubQuery.data) return;
    setPubEnabled(Boolean(pubQuery.data.enabled));
    if (typeof pubQuery.data.minimum_severity === 'string') {
      setPubMinSeverity(
        pubQuery.data.minimum_severity as
          | 'critical'
          | 'high'
          | 'medium'
          | 'low',
      );
    }
  }, [pubQuery.data]);

  useEffect(() => {
    if (!agentQuery.data) return;
    setAgentEnabled(Boolean(agentQuery.data.enabled));
    setShadowExcluded(Boolean(agentQuery.data.shadow_excluded));
    setAgentVersion(Number(agentQuery.data.version ?? 0));
  }, [agentQuery.data]);

  async function revealWebhookToken() {
    if (!repoId) return;
    setTokenLoading(true);
    setErrorMsg(null);
    try {
      const payload = await legacyFetchNoStoreJson<{
        webhook_token?: string;
        token?: string;
      }>(`/api/repositories/${repoId}/webhook-token`);
      setWebhookToken(payload.webhook_token ?? payload.token ?? '未配置');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '获取 Webhook 令牌失败');
    } finally {
      setTokenLoading(false);
    }
  }

  async function handleRotateToken() {
    if (
      !repoId ||
      !window.confirm('轮换 Webhook 令牌后需同步更新 GitLab 配置，确认继续？')
    ) {
      return;
    }
    setErrorMsg(null);
    try {
      const res = await rotateToken.mutateAsync(repoId);
      setWebhookToken(String(res.webhook_token ?? res.token ?? '已轮换'));
      setNotice('Webhook 令牌已轮换，请立即更新 GitLab Webhook Secret');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '轮换令牌失败');
    }
  }

  async function saveBasic(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    try {
      await updateRepo.mutateAsync({
        repositoryId: repoId,
        body: {
          name: name.trim() || null,
          gitlab_url: gitlabUrl.trim() || null,
          ...(gitlabToken.trim() ? { gitlab_token: gitlabToken.trim() } : {}),
          enabled,
          enable_merge_requests: enableMrs,
          enable_default_branch_pushes: enablePushes,
        },
      });
      setGitlabToken('');
      setDirty(false);
      setNotice('基础接入配置已保存');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存基础配置失败');
    }
  }

  async function saveReviewParams(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    try {
      await Promise.all([
        saveLimits.mutateAsync({
          repositoryId: repoId,
          body: {
            max_files: maxFiles ? Number(maxFiles) : null,
            max_tokens_budget: maxTokens ? Number(maxTokens) : null,
            timeout_seconds: timeoutSec ? Number(timeoutSec) : null,
            newline_filter_enabled: newlineFilter,
          },
        }),
        savePremerge.mutateAsync({
          repositoryId: repoId,
          body: {
            enabled: premergeEnabled,
            include_description: premergeDesc,
          },
        }),
      ]);
      setDirty(false);
      setNotice('评审参数与合并前评审设置已保存');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存评审参数失败');
    }
  }

  async function saveAgentConfig(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    try {
      await saveAgent.mutateAsync({
        repositoryId: repoId,
        body: {
          enabled: agentEnabled,
          shadow_excluded: shadowExcluded,
          version: agentVersion,
        },
      });
      setDirty(false);
      setNotice('自建 Agent 项目设置已保存');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `${err.message}（若提示版本冲突请关闭重开）`
          : '保存 Agent 设置失败',
      );
    }
  }

  async function savePublishConfig(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    try {
      await Promise.all([
        saveGate.mutateAsync({
          repositoryId: repoId,
          body: {
            enabled: gateEnabled,
            block_severities: gateSeverities,
            summary_comment_enabled: gateSummary,
          },
        }),
        savePub.mutateAsync({
          repositoryId: repoId,
          body: {
            enabled: pubEnabled,
            minimum_severity: pubMinSeverity,
          },
        }),
        saveNotify.mutateAsync({
          repositoryId: repoId,
          body: {
            minimum_severity: notifyMinSeverity,
          },
        }),
      ]);
      setDirty(false);
      setNotice('门禁、行内评论与通知策略已保存');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存发布配置失败');
    }
  }

  const checks = checksQuery.data ?? [];

  return (
    <Sheet
      onOpenChange={(nextOpen) => {
        if (
          !nextOpen &&
          dirty &&
          !window.confirm('当前配置有未保存修改，确定关闭？')
        ) {
          return;
        }
        onOpenChange(nextOpen);
      }}
      open={open}
    >
      <SheetContent className="max-w-2xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>项目配置 · {repository?.name ?? `#${repoId}`}</SheetTitle>
          <SheetDescription>
            支持基础接入、评审参数、自建 Agent、结果发布与实时连通性诊断。
          </SheetDescription>
        </SheetHeader>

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

        <Tabs
          onValueChange={(val) => onSectionChange(val as RepoConfigSection)}
          value={section}
        >
          <TabsList className="w-full flex-wrap">
            <TabsTrigger value="basic">基础接入</TabsTrigger>
            <TabsTrigger value="review">评审参数</TabsTrigger>
            <TabsTrigger value="agent">自建 Agent</TabsTrigger>
            <TabsTrigger value="publish">结果发布</TabsTrigger>
            <TabsTrigger value="diagnostics">接入诊断</TabsTrigger>
          </TabsList>

          {/* Tab 1: 基础接入 */}
          <TabsContent className="space-y-4 pt-2" value="basic">
            <div className="space-y-2 rounded-lg border border-border bg-secondary/20 p-3 text-xs">
              <div className="font-medium text-foreground">
                GitLab Webhook 接入信息
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="break-all font-mono text-[11px]">
                  {repository?.webhook_url ?? webhookCallbackUrl}
                </code>
                <CopyButton
                  label="复制地址"
                  value={repository?.webhook_url ?? webhookCallbackUrl}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  disabled={tokenLoading}
                  onClick={() => void revealWebhookToken()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <KeyRound className="mr-1 size-3.5" />
                  {tokenLoading ? '读取中…' : '查看 Secret 令牌'}
                </Button>
                {canEdit ? (
                  <Button
                    disabled={rotateToken.isPending}
                    onClick={() => void handleRotateToken()}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <RotateCw className="mr-1 size-3.5" />
                    轮换令牌
                  </Button>
                ) : null}
                {webhookToken ? (
                  <div className="flex items-center gap-1.5">
                    <code className="rounded bg-surface px-2 py-0.5 font-mono text-[11px]">
                      {webhookToken}
                    </code>
                    <CopyButton label="复制令牌" value={webhookToken} />
                  </div>
                ) : null}
              </div>
            </div>

            <form className="space-y-3 text-xs" onSubmit={saveBasic}>
              <div className="space-y-1">
                <label className="font-medium" htmlFor="repo-edit-name">
                  项目显示名称
                </label>
                <Input
                  disabled={!canEdit}
                  id="repo-edit-name"
                  onChange={(e) => {
                    setName(e.target.value);
                    setDirty(true);
                  }}
                  value={name}
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium" htmlFor="repo-edit-url">
                  GitLab 实例地址
                </label>
                <Input
                  disabled={!canEdit}
                  id="repo-edit-url"
                  onChange={(e) => {
                    setGitlabUrl(e.target.value);
                    setDirty(true);
                  }}
                  value={gitlabUrl}
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium" htmlFor="repo-edit-token">
                  GitLab Access Token（留空保持原值）
                </label>
                <Input
                  disabled={!canEdit}
                  id="repo-edit-token"
                  onChange={(e) => {
                    setGitlabToken(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="留空不修改已有令牌"
                  type="password"
                  value={gitlabToken}
                />
              </div>
              <div className="flex flex-wrap gap-4 pt-1">
                <label className="flex items-center gap-1.5">
                  <input
                    checked={enabled}
                    disabled={!canEdit}
                    onChange={(e) => {
                      setEnabled(e.target.checked);
                      setDirty(true);
                    }}
                    type="checkbox"
                  />
                  启用评审
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    checked={enableMrs}
                    disabled={!canEdit}
                    onChange={(e) => {
                      setEnableMrs(e.target.checked);
                      setDirty(true);
                    }}
                    type="checkbox"
                  />
                  启用 MR 评审
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    checked={enablePushes}
                    disabled={!canEdit}
                    onChange={(e) => {
                      setEnablePushes(e.target.checked);
                      setDirty(true);
                    }}
                    type="checkbox"
                  />
                  启用目标分支 Push 评审
                </label>
              </div>
              {canEdit ? (
                <Button disabled={updateRepo.isPending} size="sm" type="submit">
                  {updateRepo.isPending ? '保存中…' : '保存基础接入'}
                </Button>
              ) : null}
            </form>
          </TabsContent>

          {/* Tab 2: 评审参数 */}
          <TabsContent className="space-y-4 pt-2" value="review">
            <form className="space-y-3 text-xs" onSubmit={saveReviewParams}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="limit-files">
                    最大文件数
                  </label>
                  <Input
                    disabled={!canEdit}
                    id="limit-files"
                    onChange={(e) => {
                      setMaxFiles(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="默认继承全局"
                    type="number"
                    value={maxFiles}
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="limit-tokens">
                    Token 预算上限
                  </label>
                  <Input
                    disabled={!canEdit}
                    id="limit-tokens"
                    onChange={(e) => {
                      setMaxTokens(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="默认继承全局"
                    type="number"
                    value={maxTokens}
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="limit-timeout">
                    单次超时（秒）
                  </label>
                  <Input
                    disabled={!canEdit}
                    id="limit-timeout"
                    onChange={(e) => {
                      setTimeoutSec(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="默认继承全局"
                    type="number"
                    value={timeoutSec}
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-1.5">
                  <input
                    checked={newlineFilter}
                    disabled={!canEdit}
                    onChange={(e) => {
                      setNewlineFilter(e.target.checked);
                      setDirty(true);
                    }}
                    type="checkbox"
                  />
                  启用纯空行改动过滤
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    checked={premergeEnabled}
                    disabled={!canEdit}
                    onChange={(e) => {
                      setPremergeEnabled(e.target.checked);
                      setDirty(true);
                    }}
                    type="checkbox"
                  />
                  启用合并前 MR 自动评审
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    checked={premergeDesc}
                    disabled={!canEdit}
                    onChange={(e) => {
                      setPremergeDesc(e.target.checked);
                      setDirty(true);
                    }}
                    type="checkbox"
                  />
                  评审上下文包含 MR 描述
                </label>
              </div>
              {canEdit ? (
                <Button
                  disabled={saveLimits.isPending || savePremerge.isPending}
                  size="sm"
                  type="submit"
                >
                  保存评审参数
                </Button>
              ) : null}
            </form>
          </TabsContent>

          {/* Tab 3: 自建 Agent */}
          <TabsContent className="space-y-4 pt-2" value="agent">
            <form className="space-y-3 text-xs" onSubmit={saveAgentConfig}>
              <div className="rounded-lg border border-border bg-secondary/20 p-3">
                当前生效模型：
                <strong>
                  {String(agentQuery.data?.effective_model ?? '继承全局默认')}
                </strong>
              </div>
              <label className="flex items-center gap-2">
                <input
                  checked={agentEnabled}
                  disabled={!canEdit}
                  onChange={(e) => {
                    setAgentEnabled(e.target.checked);
                    setDirty(true);
                  }}
                  type="checkbox"
                />
                启用该项目自建 Agent 评审试点
              </label>
              <label className="flex items-center gap-2">
                <input
                  checked={shadowExcluded}
                  disabled={!canEdit}
                  onChange={(e) => {
                    setShadowExcluded(e.target.checked);
                    setDirty(true);
                  }}
                  type="checkbox"
                />
                从全局影子对比抽样中排除此项目
              </label>
              {canEdit ? (
                <Button disabled={saveAgent.isPending} size="sm" type="submit">
                  保存自建 Agent 配置
                </Button>
              ) : null}
            </form>
          </TabsContent>

          {/* Tab 4: 结果发布 */}
          <TabsContent className="space-y-4 pt-2" value="publish">
            <form className="space-y-4 text-xs" onSubmit={savePublishConfig}>
              <div className="space-y-2 rounded-lg border border-border p-3">
                <div className="font-semibold text-foreground">
                  GitLab 合并门禁
                </div>
                <label className="flex items-center gap-2">
                  <input
                    checked={gateEnabled}
                    disabled={!canEdit}
                    onChange={(e) => {
                      setGateEnabled(e.target.checked);
                      setDirty(true);
                    }}
                    type="checkbox"
                  />
                  开启 Commit Status 阻断门禁
                </label>
                <label className="flex items-center gap-2">
                  <input
                    checked={gateSummary}
                    disabled={!canEdit}
                    onChange={(e) => {
                      setGateSummary(e.target.checked);
                      setDirty(true);
                    }}
                    type="checkbox"
                  />
                  在 MR 下发表评审摘要评论
                </label>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-muted">阻断级别：</span>
                  {SEVERITIES.map((sev) => {
                    const checked = gateSeverities.includes(sev);
                    return (
                      <label className="flex items-center gap-1" key={sev}>
                        <input
                          checked={checked}
                          disabled={!canEdit}
                          onChange={(e) => {
                            setDirty(true);
                            setGateSeverities((prev) =>
                              e.target.checked
                                ? [...prev, sev]
                                : prev.filter((item) => item !== sev),
                            );
                          }}
                          type="checkbox"
                        />
                        {sev}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-border p-3">
                <div className="font-semibold text-foreground">
                  GitLab 行内评论与飞书重点级别
                </div>
                <label className="flex items-center gap-2">
                  <input
                    checked={pubEnabled}
                    disabled={!canEdit}
                    onChange={(e) => {
                      setPubEnabled(e.target.checked);
                      setDirty(true);
                    }}
                    type="checkbox"
                  />
                  开启 GitLab 行内评论写回
                </label>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1">
                    <label className="text-muted" htmlFor="pub-min-sev">
                      行内评论最低级别
                    </label>
                    <select
                      className="h-8 w-full rounded-md border border-input bg-surface px-2"
                      disabled={!canEdit}
                      id="pub-min-sev"
                      onChange={(e) => {
                        setPubMinSeverity(
                          e.target.value as (typeof SEVERITIES)[number],
                        );
                        setDirty(true);
                      }}
                      value={pubMinSeverity}
                    >
                      {SEVERITIES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-muted" htmlFor="notify-min-sev">
                      飞书重点发现级别
                    </label>
                    <select
                      className="h-8 w-full rounded-md border border-input bg-surface px-2"
                      disabled={!canEdit}
                      id="notify-min-sev"
                      onChange={(e) => {
                        setNotifyMinSeverity(
                          e.target.value as (typeof SEVERITIES)[number],
                        );
                        setDirty(true);
                      }}
                      value={notifyMinSeverity}
                    >
                      {SEVERITIES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {canEdit ? (
                <Button
                  disabled={
                    saveGate.isPending ||
                    savePub.isPending ||
                    saveNotify.isPending
                  }
                  size="sm"
                  type="submit"
                >
                  保存结果发布策略
                </Button>
              ) : null}
            </form>
          </TabsContent>

          {/* Tab 5: 接入诊断 */}
          <TabsContent className="space-y-4 pt-2 text-xs" value="diagnostics">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['git', '检测 Git 拉取'],
                  ['gitlab', '检测 GitLab API'],
                  ['model', '检测模型连通'],
                  ['feishu', '检测飞书通知'],
                ] as const
              ).map(([kind, label]) => (
                <Button
                  disabled={runCheck.isPending}
                  key={kind}
                  onClick={() => {
                    if (
                      kind === 'model' &&
                      !window.confirm(
                        '检测模型连通性会发送最小探活请求并可能产生极少量费用，确认继续？',
                      )
                    ) {
                      return;
                    }
                    if (
                      kind === 'feishu' &&
                      !window.confirm(
                        '检测飞书通知会向该项目关联的飞书群发送一条测试消息，确认继续？',
                      )
                    ) {
                      return;
                    }
                    runCheck.mutate({
                      kind,
                      repository_id: repoId,
                      ...(kind === 'model' &&
                      typeof repository?.model_profile_id === 'number'
                        ? { model_profile_id: repository.model_profile_id }
                        : {}),
                      ...(kind === 'feishu' &&
                      typeof repository?.notification_target_id === 'number'
                        ? {
                            notification_target_id:
                              repository.notification_target_id,
                          }
                        : {}),
                    });
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Activity className="mr-1.5 size-3.5" />
                  {label}
                </Button>
              ))}
            </div>

            <div className="space-y-2">
              {checks.length === 0 ? (
                <p className="text-muted">
                  暂无连接诊断记录，点击上方按钮触发。
                </p>
              ) : (
                checks.slice(0, 10).map((chk) => {
                  const st = String(chk.status ?? 'unknown');
                  return (
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
                      key={String(
                        chk.id ??
                          `${String(chk.kind)}-${String(chk.created_at)}`,
                      )}
                    >
                      <div>
                        <span className="font-medium text-foreground">
                          {String(chk.kind ?? '-')}
                        </span>
                        {chk.message || chk.error ? (
                          <span className="ml-2 text-muted">
                            {String(chk.message ?? chk.error)}
                          </span>
                        ) : null}
                      </div>
                      <Badge
                        variant={
                          st === 'passed' || st === 'ok' || st === 'succeeded'
                            ? 'success'
                            : st === 'failed'
                              ? 'destructive'
                              : 'secondary'
                        }
                      >
                        {st}
                      </Badge>
                    </div>
                  );
                })
              )}
            </div>
          </TabsContent>
        </Tabs>
      </SheetContent>
    </Sheet>
  );
}
