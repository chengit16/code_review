'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Search } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useUnsavedChangesGuard } from '@/components/shared/unsaved-changes-guard';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { parseProblemDetails } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  useSaveFeedbackConfigMutation,
  useTestFeedbackGitlabMutation,
  useTestFeedbackLocalRepoMutation,
} from '../api/mutations';
import { feedbackConfigQuery, modelProfilesQuery } from '../api/queries';

interface FeedbackConfigDraft {
  version: number;
  enabled: boolean;
  platform_enabled: boolean;
  repository_enabled: boolean;
  auto_draft_code: boolean;
  auto_create_mr: boolean;
  model_profile_id: string;
  local_repo_path: string;
  local_base_branch: string;
  local_auto_push: boolean;
  gitlab_url: string;
  gitlab_project_id: string;
  base_branch: string;
  gitlab_token: string;
  clear_gitlab_token: boolean;
}

function toDraft(cfg: Record<string, unknown>): FeedbackConfigDraft {
  return {
    version:
      typeof cfg.version === 'number' && cfg.version >= 1 ? cfg.version : 1,
    enabled: Boolean(cfg.enabled),
    platform_enabled: cfg.platform_enabled !== false,
    repository_enabled: cfg.repository_enabled !== false,
    auto_draft_code: Boolean(cfg.auto_draft_code),
    auto_create_mr: Boolean(cfg.auto_create_mr),
    model_profile_id:
      cfg.model_profile_id != null ? String(cfg.model_profile_id) : '',
    local_repo_path: String(cfg.local_repo_path ?? ''),
    local_base_branch: String(cfg.local_base_branch || 'master'),
    local_auto_push: Boolean(cfg.local_auto_push),
    gitlab_url: String(cfg.gitlab_url ?? ''),
    gitlab_project_id:
      cfg.gitlab_project_id != null ? String(cfg.gitlab_project_id) : '',
    base_branch: String(cfg.base_branch || 'main'),
    gitlab_token: '',
    clear_gitlab_token: false,
  };
}

function draftsEqual(a: FeedbackConfigDraft, b: FeedbackConfigDraft): boolean {
  return (
    a.enabled === b.enabled &&
    a.platform_enabled === b.platform_enabled &&
    a.repository_enabled === b.repository_enabled &&
    a.auto_draft_code === b.auto_draft_code &&
    a.auto_create_mr === b.auto_create_mr &&
    a.model_profile_id === b.model_profile_id &&
    a.local_repo_path === b.local_repo_path &&
    a.local_base_branch === b.local_base_branch &&
    a.local_auto_push === b.local_auto_push &&
    a.gitlab_url === b.gitlab_url &&
    a.gitlab_project_id === b.gitlab_project_id &&
    a.base_branch === b.base_branch &&
    a.gitlab_token === b.gitlab_token &&
    a.clear_gitlab_token === b.clear_gitlab_token
  );
}

/** 优化反馈自动化联动配置（1:1 对齐 8781 两列卡片布局、乐观锁版本冲突防护与草稿状态条）。 */
export function FeedbackConfigPanel({ canEdit }: { canEdit: boolean }) {
  const configQuery = useQuery(feedbackConfigQuery());
  const modelsQuery = useQuery(modelProfilesQuery());
  const saveConfig = useSaveFeedbackConfigMutation();
  const testGitlab = useTestFeedbackGitlabMutation();
  const testLocal = useTestFeedbackLocalRepoMutation();

  const [draft, setDraft] = useState<FeedbackConfigDraft | null>(null);
  const [conflict, setConflict] = useState(false);
  const [localResult, setLocalResult] = useState('');
  const [gitlabResult, setGitlabResult] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const savingRef = useRef(false);

  const saved = useMemo(
    () => (configQuery.data ? toDraft(configQuery.data) : null),
    [configQuery.data],
  );
  const current = draft ?? saved;

  useUnsavedChangesGuard(Boolean(draft));

  function updateField<K extends keyof FeedbackConfigDraft>(
    key: K,
    value: FeedbackConfigDraft[K],
  ) {
    if (!saved) return;
    setNotice(null);
    setErrorMsg(null);
    setDraft((prev) => {
      const next = { ...(prev ?? saved), [key]: value };
      return draftsEqual(next, saved) ? null : next;
    });
  }

  const versionChanged = Boolean(
    draft && saved && draft.version !== saved.version,
  );
  const blocked =
    configQuery.isError || configQuery.isFetching || versionChanged || conflict;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || !draft || blocked || savingRef.current) return;
    savingRef.current = true;
    setLocalResult('');
    setGitlabResult('');
    setNotice(null);
    setErrorMsg(null);
    try {
      await saveConfig.mutateAsync({
        enabled: draft.enabled,
        platform_enabled: draft.platform_enabled,
        repository_enabled: draft.repository_enabled,
        auto_draft_code: draft.auto_draft_code,
        auto_create_mr: draft.auto_create_mr,
        model_profile_id: draft.model_profile_id
          ? Number(draft.model_profile_id)
          : null,
        local_repo_path: draft.local_repo_path.trim(),
        local_base_branch: draft.local_base_branch.trim() || 'master',
        local_auto_push: draft.local_auto_push,
        gitlab_url: draft.gitlab_url.trim(),
        gitlab_project_id: draft.gitlab_project_id
          ? Number(draft.gitlab_project_id)
          : null,
        base_branch: draft.base_branch.trim() || 'main',
        ...(draft.clear_gitlab_token
          ? { clear_gitlab_token: true }
          : draft.gitlab_token.trim()
            ? { gitlab_token: draft.gitlab_token.trim() }
            : {}),
        expected_version: draft.version,
      });
      setDraft(null);
      setConflict(false);
      setNotice('优化反馈自动化配置已保存');
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      if (status === 409) {
        setConflict(true);
        void configQuery.refetch();
      } else {
        setErrorMsg(parseProblemDetails(err).message);
      }
    } finally {
      savingRef.current = false;
    }
  }

  async function runLocalTest() {
    setLocalResult('');
    setErrorMsg(null);
    try {
      const result = await testLocal.mutateAsync();
      setLocalResult(
        result.repo_path
          ? `本地仓库可用：${String(result.repo_path)}（${String(result.base_branch)} @ ${String(result.head_sha)}）`
          : '本地仓库检测通过',
      );
    } catch (error) {
      setErrorMsg(parseProblemDetails(error).message);
    }
  }

  async function runGitlabTest() {
    setGitlabResult('');
    setErrorMsg(null);
    try {
      const result = await testGitlab.mutateAsync();
      setGitlabResult(
        result.project_name
          ? `GitLab 连接成功：${String(result.project_name)}（${String(result.base_branch)} @ ${String(result.head_sha)}）`
          : 'GitLab 连通测试通过',
      );
    } catch (error) {
      setErrorMsg(parseProblemDetails(error).message);
    }
  }

  if (configQuery.isPending && !configQuery.data) {
    return <Skeleton className="h-52 w-full" />;
  }

  if (configQuery.isError && !configQuery.data) {
    return (
      <Card className="space-y-3 rounded-xl border-card-border p-8 text-center">
        <h2 className="text-base font-semibold text-foreground">
          无法读取优化反馈联动配置
        </h2>
        <p className="text-sm text-muted">读取成功后可编辑和保存配置。</p>
        <p className="text-xs text-danger" role="alert">
          {parseProblemDetails(configQuery.error).message}
        </p>
        <div>
          <Button
            onClick={() => void configQuery.refetch()}
            type="button"
            variant="primary"
          >
            重新读取
          </Button>
        </div>
      </Card>
    );
  }

  if (!current) return null;

  const models = modelsQuery.data ?? [];
  const hasToken = Boolean(configQuery.data?.has_gitlab_token);
  const isBusy =
    saveConfig.isPending || testLocal.isPending || testGitlab.isPending;

  const statusTone = saveConfig.isPending
    ? 'muted'
    : blocked
      ? 'muted'
      : draft
        ? 'dirty'
        : 'saved';
  const statusText = saveConfig.isPending
    ? '正在保存'
    : blocked
      ? '配置待核对'
      : draft
        ? '有未保存的更改'
        : '当前配置已保存';

  return (
    <form className="space-y-3.5 text-sm" onSubmit={handleSave}>
      {configQuery.isError ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger-border bg-danger-soft px-4 py-2.5 text-xs text-danger"
          role="alert"
        >
          <span>无法核对当前配置，已暂停保存</span>
          <Button
            onClick={() => void configQuery.refetch()}
            size="sm"
            type="button"
            variant="outline"
          >
            重新读取
          </Button>
        </div>
      ) : null}

      {versionChanged || conflict ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-border bg-warning-soft px-4 py-2.5 text-xs text-warning"
          role="alert"
        >
          <span>配置已更新，当前草稿仍保留</span>
          <Button
            onClick={() => {
              if (window.confirm('放弃当前草稿并载入最新配置？')) {
                setDraft(null);
                setConflict(false);
                void configQuery.refetch();
              }
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            载入最新配置
          </Button>
        </div>
      ) : null}

      <fieldset
        className="grid grid-cols-1 gap-3.5 sm:grid-cols-2"
        disabled={!canEdit || isBusy}
      >
        {/* 卡片 1：AI 分析与草稿（跨两列） */}
        <Card
          aria-labelledby="fb-analysis-heading"
          className="space-y-4 rounded-xl border-card-border px-5 py-[18px] sm:col-span-2"
          role="region"
        >
          <h2 className="text-base font-semibold" id="fb-analysis-heading">
            AI 分析与草稿
          </h2>
          <div className="grid grid-cols-1 gap-x-5 gap-y-3.5 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                className="block text-[13px] font-medium text-muted"
                htmlFor="fb-cfg-model"
              >
                分析与草稿模型
              </label>
              <select
                className="h-10 w-full rounded-md border border-input bg-surface px-3 text-sm"
                id="fb-cfg-model"
                onChange={(event) =>
                  updateField('model_profile_id', event.target.value)
                }
                value={current.model_profile_id}
              >
                <option value="">复用当前启用的评审模型</option>
                {current.model_profile_id &&
                !models.some(
                  (model) => String(model.id) === current.model_profile_id,
                ) ? (
                  <option value={current.model_profile_id}>
                    模型 #{current.model_profile_id}
                  </option>
                ) : null}
                {models.map((model) => (
                  <option key={String(model.id)} value={String(model.id)}>
                    {model.model
                      ? `${String(model.name ?? `#${model.id}`)} (${String(model.model)})`
                      : String(model.name ?? `#${model.id}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <span className="block text-[13px] font-medium text-muted">
                草稿生成
              </span>
              <div className="flex h-10 items-center justify-between gap-3">
                <span className="text-[13px] text-foreground">
                  自动生成并提交代码草稿
                </span>
                <Switch
                  aria-label="自动生成并提交代码草稿"
                  checked={current.auto_draft_code}
                  disabled={!canEdit || isBusy}
                  onCheckedChange={(checked) =>
                    updateField('auto_draft_code', checked)
                  }
                />
              </div>
            </div>
          </div>
        </Card>

        {/* 卡片 2：本平台 · 本地 Git（左下，内嵌平台 GitLab 联动） */}
        <Card
          aria-labelledby="fb-platform-heading"
          className="flex h-full flex-col space-y-4 rounded-xl border-card-border px-5 py-[18px]"
          role="region"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold" id="fb-platform-heading">
              本平台 · 本地 Git
            </h2>
            <Switch
              aria-labelledby="fb-platform-heading"
              checked={current.platform_enabled}
              disabled={!canEdit || isBusy}
              onCheckedChange={(checked) =>
                updateField('platform_enabled', checked)
              }
            />
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <label
                className="block text-[13px] font-medium text-muted"
                htmlFor="fb-local-path"
              >
                本地仓库路径
              </label>
              <Input
                className="h-10 rounded-md bg-surface"
                id="fb-local-path"
                onChange={(event) =>
                  updateField('local_repo_path', event.target.value)
                }
                placeholder="留空自动探测"
                value={current.local_repo_path}
              />
            </div>
            <div className="space-y-1.5">
              <label
                className="block text-[13px] font-medium text-muted"
                htmlFor="fb-local-branch"
              >
                本地基线分支
              </label>
              <Input
                className="h-10 rounded-md bg-surface"
                id="fb-local-branch"
                onChange={(event) =>
                  updateField('local_base_branch', event.target.value)
                }
                placeholder="master"
                value={current.local_base_branch}
              />
            </div>
            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-[13px] text-foreground">
                自动推送分支至 origin
              </span>
              <Switch
                aria-label="自动推送分支至 origin"
                checked={current.local_auto_push}
                disabled={!canEdit || isBusy}
                onCheckedChange={(checked) =>
                  updateField('local_auto_push', checked)
                }
              />
            </div>
          </div>

          {localResult ? (
            <p className="text-xs text-success" role="status">
              {localResult}
            </p>
          ) : null}

          <div className="mt-auto flex flex-wrap items-start justify-between gap-3 border-t border-border pt-3">
            <details className="min-w-0 flex-1">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[13px] font-medium text-accent">
                <span>平台 GitLab 联动</span>
                <ChevronDown className="size-3.5" />
              </summary>
              <div className="mt-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-foreground">
                    本平台改用远程 GitLab API
                  </span>
                  <Switch
                    aria-label="本平台改用远程 GitLab API"
                    checked={current.enabled}
                    disabled={!canEdit || isBusy}
                    onCheckedChange={(checked) =>
                      updateField('enabled', checked)
                    }
                    size="sm"
                  />
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1 sm:col-span-2">
                    <label
                      className="block text-xs text-muted"
                      htmlFor="fb-gitlab-url"
                    >
                      平台 GitLab 地址
                    </label>
                    <Input
                      className="h-9 bg-surface text-xs"
                      id="fb-gitlab-url"
                      onChange={(event) =>
                        updateField('gitlab_url', event.target.value)
                      }
                      placeholder="https://gitlab.example.com"
                      value={current.gitlab_url}
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      className="block text-xs text-muted"
                      htmlFor="fb-gitlab-project"
                    >
                      平台 Project ID
                    </label>
                    <Input
                      className="h-9 bg-surface text-xs"
                      id="fb-gitlab-project"
                      min={1}
                      onChange={(event) =>
                        updateField('gitlab_project_id', event.target.value)
                      }
                      type="number"
                      value={current.gitlab_project_id}
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      className="block text-xs text-muted"
                      htmlFor="fb-gitlab-branch"
                    >
                      平台 GitLab 基线分支
                    </label>
                    <Input
                      className="h-9 bg-surface text-xs"
                      id="fb-gitlab-branch"
                      onChange={(event) =>
                        updateField('base_branch', event.target.value)
                      }
                      placeholder="main"
                      value={current.base_branch}
                    />
                  </div>
                </div>
                <Button
                  onClick={() => void runGitlabTest()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {testGitlab.isPending ? '测试中…' : '测试平台 GitLab 连通性'}
                </Button>
                {gitlabResult ? (
                  <p className="text-xs text-success" role="status">
                    {gitlabResult}
                  </p>
                ) : null}
              </div>
            </details>

            <Button
              className="shrink-0"
              onClick={() => void runLocalTest()}
              size="sm"
              type="button"
              variant="outline"
            >
              <Search className="size-3.5" />
              {testLocal.isPending ? '检测中…' : '检测本地仓库'}
            </Button>
          </div>
        </Card>

        {/* 卡片 3：业务项目 · GitLab（右下） */}
        <Card
          aria-labelledby="fb-gitlab-heading"
          className="flex h-full flex-col space-y-4 rounded-xl border-card-border px-5 py-[18px]"
          role="region"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold" id="fb-gitlab-heading">
              业务项目 · GitLab
            </h2>
            <Switch
              aria-labelledby="fb-gitlab-heading"
              checked={current.repository_enabled}
              disabled={!canEdit || isBusy}
              onCheckedChange={(checked) =>
                updateField('repository_enabled', checked)
              }
            />
          </div>

          {current.repository_enabled || current.enabled || hasToken ? (
            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <label
                  className="block text-[13px] font-medium text-muted"
                  htmlFor="fb-cfg-token"
                >
                  GitLab 可写 Token（可选）
                </label>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <SecretInput
                      className="h-10 rounded-md bg-surface"
                      disabled={current.clear_gitlab_token}
                      id="fb-cfg-token"
                      maxLength={512}
                      onChange={(event) =>
                        updateField('gitlab_token', event.target.value)
                      }
                      placeholder={
                        hasToken
                          ? '已保存加密凭据；留空保持不变'
                          : '留空时尝试使用项目凭据'
                      }
                      secretLabel=" GitLab 可写 Token"
                      value={current.gitlab_token}
                    />
                  </div>
                  {hasToken ? (
                    <Button
                      className="h-10 shrink-0"
                      onClick={() => {
                        const nextClear = !current.clear_gitlab_token;
                        updateField('clear_gitlab_token', nextClear);
                        if (nextClear) updateField('gitlab_token', '');
                      }}
                      size="sm"
                      type="button"
                      variant={
                        current.clear_gitlab_token ? 'destructive' : 'outline'
                      }
                    >
                      {current.clear_gitlab_token ? '已标记清空' : '清空'}
                    </Button>
                  ) : null}
                </div>
              </div>

              {current.repository_enabled ? (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[13px] text-foreground">
                      自动创建 Draft MR
                    </span>
                    <Switch
                      aria-label="自动创建 Draft MR"
                      checked={current.auto_create_mr}
                      disabled={!canEdit || isBusy}
                      onCheckedChange={(checked) =>
                        updateField('auto_create_mr', checked)
                      }
                    />
                  </div>

                  <div className="rounded-lg bg-[#f5f6f8] px-3.5 py-3 text-[13px] text-muted">
                    仅创建草稿合并请求，不会自动合并。
                  </div>
                </>
              ) : null}
            </div>
          ) : (
            <p className="text-[13px] text-subtle">
              开启后允许提交已接入业务项目的优化反馈并自动创建 Draft MR。
            </p>
          )}
        </Card>
      </fieldset>

      {notice ? (
        <p className="text-xs text-success" role="status">
          {notice}
        </p>
      ) : null}
      {errorMsg ? (
        <p className="text-xs text-danger" role="alert">
          {errorMsg}
        </p>
      ) : null}

      {/* 底部独立保存条 */}
      <Card className="flex flex-wrap items-center justify-between gap-2.5 rounded-[10px] border-card-border px-4 py-3">
        <span
          className={cn(
            'inline-flex items-center gap-2 text-[13px]',
            statusTone === 'saved'
              ? 'text-[#247357]'
              : statusTone === 'dirty'
                ? 'font-medium text-[#b45309]'
                : 'text-muted',
          )}
          role="status"
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-[7px] shrink-0 rounded-full',
              statusTone === 'saved'
                ? 'bg-[#22c55e]'
                : statusTone === 'dirty'
                  ? 'bg-[#d97706]'
                  : 'bg-[#9ca3af]',
            )}
          />
          <span>{statusText}</span>
        </span>
        {canEdit ? (
          <Button
            className="h-10 rounded-md px-4 text-sm"
            disabled={!draft || blocked || isBusy}
            type="submit"
          >
            {saveConfig.isPending ? '保存中…' : '保存配置'}
          </Button>
        ) : null}
      </Card>
    </form>
  );
}
