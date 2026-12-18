'use client';

import { useQuery } from '@tanstack/react-query';
import { Activity, KeyRound, RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CopyButton } from '@/components/shared/copy-button';
import { useUnsavedChangesGuard } from '@/components/shared/unsaved-changes-guard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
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
  repositoryAgentSchemesQuery,
  repositoryAgentSettingsQuery,
  repositoryConnectionChecksQuery,
  repositoryFeedbackSummaryQuery,
  repositoryFeishuTargetsQuery,
  repositoryGitlabGateQuery,
  repositoryGitlabPublicationQuery,
  repositoryLimitsQuery,
  repositoryModelProfilesQuery,
  repositoryPremergeQuery,
  repositoryRecentEventsQuery,
} from '../api/queries';
import type { RepositoryItem } from '../schema';

export type RepoConfigSection =
  | 'connection'
  | 'review'
  | 'agent'
  | 'publication'
  | 'diagnosis'
  | 'basic'
  | 'publish'
  | 'diagnostics';

type CanonicalSection =
  'connection' | 'review' | 'agent' | 'publication' | 'diagnosis';

function normalizeSection(section: RepoConfigSection): CanonicalSection {
  if (section === 'basic') return 'connection';
  if (section === 'publish') return 'publication';
  if (section === 'diagnostics') return 'diagnosis';
  return section;
}

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;

const SEVERITY_LABELS: Record<string, string> = {
  critical: '严重 (critical)',
  high: '高 (high)',
  medium: '中 (medium)',
  low: '低 (low)',
};

const CHECK_KINDS = [
  { kind: 'git', label: 'Git 拉取' },
  { kind: 'gitlab', label: 'GitLab API' },
  { kind: 'model', label: '评审模型' },
  { kind: 'feishu', label: '飞书通知' },
] as const;

/** 项目 820px 居中 5 标签配置弹窗：基础接入、评审参数、自建 Agent、结果发布与接入诊断，含统一未保存守卫。 */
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
  const activeTab = normalizeSection(section);

  const [dirty, setDirty] = useState(false);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const [rotateConfirmOpen, setRotateConfirmOpen] = useState(false);
  const [pendingCheckKind, setPendingCheckKind] = useState<
    'model' | 'feishu' | null
  >(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Tab 1: 基础接入
  const [name, setName] = useState('');
  const [gitlabUrl, setGitlabUrl] = useState('');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [targetBranchesText, setTargetBranchesText] = useState('main');
  const [feishuTargetId, setFeishuTargetId] = useState('');
  const [gitlabToken, setGitlabToken] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [enableMrs, setEnableMrs] = useState(true);
  const [enablePushes, setEnablePushes] = useState(false);
  const [webhookToken, setWebhookToken] = useState<string | null>(null);
  const [tokenLoading, setTokenLoading] = useState(false);

  // Tab 2: 评审参数 & Premerge
  const [limitModelProfileId, setLimitModelProfileId] = useState('');
  const [maxFiles, setMaxFiles] = useState('');
  const [maxTokens, setMaxTokens] = useState('');
  const [timeoutSec, setTimeoutSec] = useState('');
  const [newlineFilter, setNewlineFilter] = useState(true);
  const [premergeEnabled, setPremergeEnabled] = useState(false);
  const [premergeDesc, setPremergeDesc] = useState(true);
  const [contextPathsText, setContextPathsText] = useState('');

  // Tab 3: 自建 Agent
  const [agentEnabled, setAgentEnabled] = useState(false);
  const [agentSchemeId, setAgentSchemeId] = useState('');
  const [agentModelProfileId, setAgentModelProfileId] = useState('');
  const [shadowExcluded, setShadowExcluded] = useState(false);
  const [agentVersion, setAgentVersion] = useState(0);

  // Tab 4: 结果发布
  const [gateEnabled, setGateEnabled] = useState(false);
  const [gateSummary, setGateSummary] = useState(true);
  const [helpfulRelease, setHelpfulRelease] = useState(false);
  const [reviewerRelease, setReviewerRelease] = useState(false);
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

  const modelsQuery = useQuery({
    ...repositoryModelProfilesQuery(),
    enabled: open,
  });
  const feishuTargetsQuery = useQuery({
    ...repositoryFeishuTargetsQuery(),
    enabled: open,
  });
  const agentSchemesQuery = useQuery({
    ...repositoryAgentSchemesQuery(),
    enabled: open,
  });
  const feedbackSummaryQuery = useQuery({
    ...repositoryFeedbackSummaryQuery(),
    enabled: open && activeTab === 'publication',
  });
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
    enabled: open && repoId > 0 && activeTab === 'diagnosis',
  });
  const recentEventsQuery = useQuery({
    ...repositoryRecentEventsQuery(repoId),
    enabled: open && repoId > 0 && activeTab === 'diagnosis',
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
    setRemoteUrl(String(repository.remote_url ?? repository.repo_url ?? ''));
    const branches =
      Array.isArray(repository.target_branches) &&
      repository.target_branches.length > 0
        ? repository.target_branches
        : [repository.target_branch ?? repository.default_branch ?? 'main'];
    setTargetBranchesText(branches.join(', '));
    const currentFeishuId =
      repository.feishu_target_id ?? repository.notification_target_id ?? null;
    setFeishuTargetId(currentFeishuId != null ? String(currentFeishuId) : '');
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
    setLimitModelProfileId(
      limitsQuery.data.model_profile_id != null
        ? String(limitsQuery.data.model_profile_id)
        : '',
    );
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
    const paths = Array.isArray(premergeQuery.data.context_paths)
      ? (premergeQuery.data.context_paths as string[])
      : [];
    setContextPathsText(paths.join('\n'));
  }, [premergeQuery.data]);

  useEffect(() => {
    if (!gateQuery.data) return;
    setGateEnabled(Boolean(gateQuery.data.enabled));
    setGateSummary(gateQuery.data.summary_comment_enabled !== false);
    setHelpfulRelease(Boolean(gateQuery.data.helpful_release_enabled));
    setReviewerRelease(Boolean(gateQuery.data.reviewer_release_enabled));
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
    setAgentSchemeId(
      agentQuery.data.scheme_id != null
        ? String(agentQuery.data.scheme_id)
        : '',
    );
    setAgentModelProfileId(
      agentQuery.data.model_profile_id != null
        ? String(agentQuery.data.model_profile_id)
        : '',
    );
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

  async function confirmRotateToken() {
    if (!repoId) return;
    setErrorMsg(null);
    try {
      const res = await rotateToken.mutateAsync(repoId);
      setWebhookToken(String(res.webhook_token ?? res.token ?? '已轮换'));
      setRotateConfirmOpen(false);
      setNotice('Webhook 令牌已轮换，请立即更新 GitLab Webhook Secret');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '轮换令牌失败');
    }
  }

  async function saveBasic(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    const parsedBranches = targetBranchesText
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const finalBranches = parsedBranches.length > 0 ? parsedBranches : ['main'];
    try {
      await updateRepo.mutateAsync({
        repositoryId: repoId,
        body: {
          name: name.trim() || null,
          gitlab_url: gitlabUrl.trim() || null,
          remote_url: remoteUrl.trim() || null,
          target_branch: finalBranches[0] ?? 'main',
          target_branches: finalBranches,
          feishu_target_id: feishuTargetId ? Number(feishuTargetId) : null,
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
    const contextPaths = contextPathsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    try {
      await Promise.all([
        saveLimits.mutateAsync({
          repositoryId: repoId,
          body: {
            model_profile_id: limitModelProfileId
              ? Number(limitModelProfileId)
              : null,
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
            context_paths: contextPaths,
          },
        }),
      ]);
      setDirty(false);
      setNotice('评审参数与合并前预审设置已保存');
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
          scheme_id: agentSchemeId ? Number(agentSchemeId) : null,
          model_profile_id: agentModelProfileId
            ? Number(agentModelProfileId)
            : null,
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
            helpful_release_enabled: helpfulRelease,
            reviewer_release_enabled: reviewerRelease,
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

  function triggerConnectionCheck(kind: 'git' | 'gitlab' | 'model' | 'feishu') {
    const modelId =
      limitModelProfileId !== ''
        ? Number(limitModelProfileId)
        : typeof repository?.model_profile_id === 'number'
          ? repository.model_profile_id
          : undefined;
    const targetId =
      feishuTargetId !== ''
        ? Number(feishuTargetId)
        : typeof repository?.notification_target_id === 'number'
          ? repository.notification_target_id
          : typeof repository?.feishu_target_id === 'number'
            ? (repository.feishu_target_id as number)
            : undefined;
    runCheck.mutate({
      kind,
      repository_id: repoId,
      ...(kind === 'model' && modelId ? { model_profile_id: modelId } : {}),
      ...(kind === 'feishu' && targetId
        ? { notification_target_id: targetId }
        : {}),
    });
  }

  const checks = checksQuery.data ?? [];
  const latestByKind = new Map<string, Record<string, unknown>>();
  for (const chk of checks) {
    const k = String(chk.kind ?? '');
    if (k && !latestByKind.has(k)) latestByKind.set(k, chk);
  }
  const recentEvents = recentEventsQuery.data ?? [];
  const modelProfiles = modelsQuery.data ?? [];
  const feishuTargets = feishuTargetsQuery.data ?? [];
  const agentSchemes = agentSchemesQuery.data ?? [];
  const repoFeedbackSummary = (feedbackSummaryQuery.data ?? []).find(
    (item) =>
      Number(item.repository_id ?? 0) === repoId ||
      String(item.repository_name ?? '') === (repository?.name ?? ''),
  );
  const effectiveScheme = agentQuery.data?.effective_scheme as
    | Record<string, unknown>
    | undefined;

  return (
    <>
      <Dialog
        onOpenChange={(nextOpen) => {
          if (!nextOpen && dirty) {
            setDiscardDialogOpen(true);
            return;
          }
          onOpenChange(nextOpen);
        }}
        open={open}
      >
        <DialogContent className="max-h-[88vh] max-w-[820px] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              <span>项目配置 · {repository?.name ?? `#${repoId}`}</span>
              {dirty ? <Badge variant="warning">有未保存修改</Badge> : null}
            </DialogTitle>
            <DialogDescription>
              支持基础接入、评审参数、自建
              Agent、结果发布与接入诊断五标签独立保存。
            </DialogDescription>
          </DialogHeader>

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
            value={activeTab}
          >
            <TabsList className="w-full flex-wrap justify-start">
              <TabsTrigger value="connection">基础接入</TabsTrigger>
              <TabsTrigger value="review">评审参数</TabsTrigger>
              <TabsTrigger value="agent">自建 Agent</TabsTrigger>
              <TabsTrigger value="publication">结果发布</TabsTrigger>
              <TabsTrigger value="diagnosis">接入诊断</TabsTrigger>
            </TabsList>

            {/* Tab 1: 基础接入 */}
            <TabsContent
              className="space-y-4 pt-3 data-[state=inactive]:hidden"
              forceMount
              value="connection"
            >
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
                      onClick={() => setRotateConfirmOpen(true)}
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
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                    <label className="font-medium" htmlFor="repo-edit-branches">
                      目标评审分支（逗号分隔）
                    </label>
                    <Input
                      disabled={!canEdit}
                      id="repo-edit-branches"
                      onChange={(e) => {
                        setTargetBranchesText(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="main, release"
                      value={targetBranchesText}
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
                    <label className="font-medium" htmlFor="repo-edit-remote">
                      Git 远端地址
                    </label>
                    <Input
                      disabled={!canEdit}
                      id="repo-edit-remote"
                      onChange={(e) => {
                        setRemoteUrl(e.target.value);
                        setDirty(true);
                      }}
                      value={remoteUrl}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium" htmlFor="repo-edit-feishu">
                      关联飞书通知群
                    </label>
                    <select
                      className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
                      disabled={!canEdit}
                      id="repo-edit-feishu"
                      onChange={(e) => {
                        setFeishuTargetId(e.target.value);
                        setDirty(true);
                      }}
                      value={feishuTargetId}
                    >
                      <option value="">不发送飞书群通知</option>
                      {feishuTargets.map((target) => (
                        <option
                          key={String(target.id)}
                          value={String(target.id ?? '')}
                        >
                          {String(
                            target.name ?? `飞书目标 #${String(target.id)}`,
                          )}
                        </option>
                      ))}
                    </select>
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
                    启用项目评审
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
                    启用合并后 MR 评审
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
                  <Button
                    disabled={updateRepo.isPending}
                    size="sm"
                    type="submit"
                  >
                    {updateRepo.isPending ? '保存中…' : '保存基础接入'}
                  </Button>
                ) : null}
              </form>
            </TabsContent>

            {/* Tab 2: 评审参数 */}
            <TabsContent
              className="space-y-4 pt-3 data-[state=inactive]:hidden"
              forceMount
              value="review"
            >
              <form className="space-y-3 text-xs" onSubmit={saveReviewParams}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="font-medium" htmlFor="limit-model">
                      项目评审模型配置
                    </label>
                    <select
                      className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
                      disabled={!canEdit}
                      id="limit-model"
                      onChange={(e) => {
                        setLimitModelProfileId(e.target.value);
                        setDirty(true);
                      }}
                      value={limitModelProfileId}
                    >
                      <option value="">继承全局默认模型</option>
                      {modelProfiles.map((profile) => (
                        <option
                          key={String(profile.id)}
                          value={String(profile.id ?? '')}
                        >
                          {String(
                            profile.name ?? `模型 #${String(profile.id)}`,
                          )}{' '}
                          ({String(profile.model ?? '')})
                        </option>
                      ))}
                    </select>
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
                      placeholder="留空继承全局"
                      type="number"
                      value={timeoutSec}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium" htmlFor="limit-files">
                      最大文件数上限
                    </label>
                    <Input
                      disabled={!canEdit}
                      id="limit-files"
                      onChange={(e) => {
                        setMaxFiles(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="留空表示无限制"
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
                      placeholder="留空表示无限制"
                      type="number"
                      value={maxTokens}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 pt-1">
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
                    预审上下文包含 MR 描述
                  </label>
                </div>

                <div className="space-y-1">
                  <label className="font-medium" htmlFor="premerge-context">
                    附加仓库上下文路径（每行一个路径，如 docs/architecture.md）
                  </label>
                  <textarea
                    className="min-h-20 w-full rounded-lg border border-input bg-surface px-3 py-2 font-mono text-xs outline-none focus:border-accent"
                    disabled={!canEdit}
                    id="premerge-context"
                    onChange={(e) => {
                      setContextPathsText(e.target.value);
                      setDirty(true);
                    }}
                    placeholder={'AGENTS.md\ndocs/domain-rules.md'}
                    value={contextPathsText}
                  />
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
            <TabsContent
              className="space-y-4 pt-3 data-[state=inactive]:hidden"
              forceMount
              value="agent"
            >
              <form className="space-y-3 text-xs" onSubmit={saveAgentConfig}>
                <div className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-secondary/20 p-3 sm:grid-cols-2">
                  <div>
                    当前生效方案：
                    <strong>
                      {String(
                        effectiveScheme?.name ??
                          effectiveScheme?.title ??
                          '全局默认方案',
                      )}
                    </strong>
                  </div>
                  <div>
                    当前生效模型：
                    <strong>
                      {String(
                        agentQuery.data?.effective_model ?? '继承全局默认',
                      )}
                    </strong>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label
                      className="font-medium"
                      htmlFor="agent-scheme-select"
                    >
                      项目绑定方案
                    </label>
                    <select
                      className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
                      disabled={!canEdit}
                      id="agent-scheme-select"
                      onChange={(e) => {
                        setAgentSchemeId(e.target.value);
                        setDirty(true);
                      }}
                      value={agentSchemeId}
                    >
                      <option value="">跟随全局默认方案</option>
                      {agentSchemes.map((scheme) => (
                        <option
                          key={String(scheme.id)}
                          value={String(scheme.id ?? '')}
                        >
                          #{String(scheme.id)}{' '}
                          {String(scheme.name ?? scheme.title ?? '未命名方案')}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-medium" htmlFor="agent-model-select">
                      自建 Agent 模型覆盖
                    </label>
                    <select
                      className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
                      disabled={!canEdit}
                      id="agent-model-select"
                      onChange={(e) => {
                        setAgentModelProfileId(e.target.value);
                        setDirty(true);
                      }}
                      value={agentModelProfileId}
                    >
                      <option value="">继承全局 Agent/项目默认模型</option>
                      {modelProfiles.map((profile) => (
                        <option
                          key={String(profile.id)}
                          value={String(profile.id ?? '')}
                        >
                          {String(
                            profile.name ?? `模型 #${String(profile.id)}`,
                          )}{' '}
                          ({String(profile.model ?? '')})
                        </option>
                      ))}
                    </select>
                  </div>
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
                  <Button
                    disabled={saveAgent.isPending}
                    size="sm"
                    type="submit"
                  >
                    保存自建 Agent 配置
                  </Button>
                ) : null}
              </form>
            </TabsContent>

            {/* Tab 4: 结果发布 */}
            <TabsContent
              className="space-y-4 pt-3 data-[state=inactive]:hidden"
              forceMount
              value="publication"
            >
              <form className="space-y-4 text-xs" onSubmit={savePublishConfig}>
                <div className="space-y-2 rounded-lg border border-border p-3">
                  <div className="font-semibold text-foreground">
                    GitLab 合并门禁（Commit Status）
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                    <label className="flex items-center gap-2">
                      <input
                        checked={helpfulRelease}
                        disabled={!canEdit}
                        onChange={(e) => {
                          setHelpfulRelease(e.target.checked);
                          setDirty(true);
                        }}
                        type="checkbox"
                      />
                      允许「已采纳/误报」全部确认后自动放行门禁
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        checked={reviewerRelease}
                        disabled={!canEdit}
                        onChange={(e) => {
                          setReviewerRelease(e.target.checked);
                          setDirty(true);
                        }}
                        type="checkbox"
                      />
                      允许评审人放行覆盖门禁
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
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
                          {SEVERITY_LABELS[sev] ?? sev}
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
                  <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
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
                            {SEVERITY_LABELS[s] ?? s}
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
                            {SEVERITY_LABELS[s] ?? s}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* 项目历史反馈质量回显 */}
                {repoFeedbackSummary ? (
                  <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-secondary/15 p-3">
                    <div>
                      <div className="text-[11px] text-muted">已采纳反馈</div>
                      <div className="text-sm font-semibold text-success">
                        {String(repoFeedbackSummary.helpful ?? 0)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted">误报标记</div>
                      <div className="text-sm font-semibold text-danger">
                        {String(repoFeedbackSummary.false_positive ?? 0)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted">暂不处理</div>
                      <div className="text-sm font-semibold text-foreground">
                        {String(repoFeedbackSummary.ignored ?? 0)}
                      </div>
                    </div>
                  </div>
                ) : null}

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
            <TabsContent
              className="space-y-4 pt-3 text-xs data-[state=inactive]:hidden"
              forceMount
              value="diagnosis"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {CHECK_KINDS.map(({ kind, label }) => {
                  const latest = latestByKind.get(kind);
                  const st = String(latest?.status ?? '未检测');
                  const passed =
                    st === 'passed' || st === 'ok' || st === 'succeeded';
                  const stale =
                    Boolean(latest) && latest?.config_current === false;
                  return (
                    <div
                      className="flex flex-col justify-between gap-2 rounded-lg border border-border bg-secondary/15 p-3"
                      key={kind}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">
                          {label}
                        </span>
                        <Badge
                          variant={
                            stale
                              ? 'warning'
                              : passed
                                ? 'success'
                                : st === 'failed'
                                  ? 'destructive'
                                  : 'secondary'
                          }
                        >
                          {stale
                            ? '配置变更待复检'
                            : passed
                              ? '已通过'
                              : st === 'failed'
                                ? '失败'
                                : st}
                        </Badge>
                      </div>
                      <div className="line-clamp-2 text-[11px] text-muted">
                        {latest?.message || latest?.error
                          ? String(latest.message ?? latest.error)
                          : '尚未执行连通性检测'}
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10px] text-muted">
                          {latest?.created_at ? String(latest.created_at) : ''}
                        </span>
                        <Button
                          disabled={runCheck.isPending}
                          onClick={() => {
                            if (kind === 'model' || kind === 'feishu') {
                              setPendingCheckKind(kind);
                            } else {
                              triggerConnectionCheck(kind);
                            }
                          }}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          <Activity className="mr-1 size-3" />
                          立即检测
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-foreground">
                  最近 5 条 Webhook 事件
                </div>
                {recentEvents.length === 0 ? (
                  <p className="text-muted">暂无该项目的 Webhook 接收记录。</p>
                ) : (
                  <div className="space-y-1.5">
                    {recentEvents.slice(0, 5).map((ev) => (
                      <div
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-1.5"
                        key={String(
                          ev.id ??
                            `${String(ev.event_type)}-${String(ev.created_at)}`,
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <Badge variant="outline">
                            {String(ev.event_type ?? 'webhook')}
                          </Badge>
                          <span className="font-mono text-[11px] text-muted">
                            {String(ev.branch ?? ev.target_branch ?? '-')}
                          </span>
                          {ev.mr_iid && Number(ev.mr_iid) > 0 ? (
                            <span className="font-mono text-[11px]">
                              !{String(ev.mr_iid)}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-muted">
                          <span>{String(ev.status ?? '-')}</span>
                          <span>{String(ev.created_at ?? '')}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>

      {/* 未保存修改确认弹窗 */}
      <Dialog onOpenChange={setDiscardDialogOpen} open={discardDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>放弃未保存修改？</DialogTitle>
            <DialogDescription>
              当前项目配置存在未保存的改动，关闭弹窗将丢失这些更改。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setDiscardDialogOpen(false)}
              type="button"
              variant="outline"
            >
              继续编辑
            </Button>
            <Button
              onClick={() => {
                setDiscardDialogOpen(false);
                setDirty(false);
                onOpenChange(false);
              }}
              type="button"
              variant="destructive"
            >
              放弃并关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 轮换 Webhook 令牌确认弹窗 */}
      <Dialog onOpenChange={setRotateConfirmOpen} open={rotateConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认轮换 Webhook Secret 令牌？</DialogTitle>
            <DialogDescription>
              轮换后旧令牌立即失效，请务必同步更新 GitLab 仓库设置中的 Secret
              Token。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setRotateConfirmOpen(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={rotateToken.isPending}
              onClick={() => void confirmRotateToken()}
              type="button"
              variant="destructive"
            >
              {rotateToken.isPending ? '轮换中…' : '确认轮换'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 计费/群消息类诊断二次确认弹窗 */}
      <Dialog
        onOpenChange={(v) => {
          if (!v) setPendingCheckKind(null);
        }}
        open={pendingCheckKind !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pendingCheckKind === 'model'
                ? '确认检测评审模型连通性？'
                : '确认发送飞书测试消息？'}
            </DialogTitle>
            <DialogDescription>
              {pendingCheckKind === 'model'
                ? '该检测会向模型服务发送一次最小探活请求，可能产生极少量调用费用。'
                : '该检测会向当前项目绑定的飞书群发送一条测试通知卡片。'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setPendingCheckKind(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              onClick={() => {
                if (pendingCheckKind) triggerConnectionCheck(pendingCheckKind);
                setPendingCheckKind(null);
              }}
              type="button"
            >
              确认检测
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
