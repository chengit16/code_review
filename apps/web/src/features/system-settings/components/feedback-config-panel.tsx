'use client';

import { useQuery } from '@tanstack/react-query';
import { FlaskConical, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import { Skeleton } from '@/components/ui/skeleton';
import { parseProblemDetails } from '@/lib/api';
import {
  useSaveFeedbackConfigMutation,
  useTestFeedbackGitlabMutation,
  useTestFeedbackLocalRepoMutation,
} from '../api/mutations';
import { feedbackConfigQuery, modelProfilesQuery } from '../api/queries';

export function FeedbackConfigPanel({ canEdit }: { canEdit: boolean }) {
  const configQuery = useQuery(feedbackConfigQuery());
  const modelsQuery = useQuery(modelProfilesQuery());
  const saveConfig = useSaveFeedbackConfigMutation();
  const testGitlab = useTestFeedbackGitlabMutation();
  const testLocal = useTestFeedbackLocalRepoMutation();

  const [enabled, setEnabled] = useState(false);
  const [platformEnabled, setPlatformEnabled] = useState(true);
  const [repoEnabled, setRepoEnabled] = useState(true);
  const [autoDraftCode, setAutoDraftCode] = useState(false);
  const [autoCreateMr, setAutoCreateMr] = useState(false);
  const [modelProfileId, setModelProfileId] = useState('');
  const [localRepoPath, setLocalRepoPath] = useState('');
  const [localBaseBranch, setLocalBaseBranch] = useState('master');
  const [localAutoPush, setLocalAutoPush] = useState(false);
  const [gitlabAdvancedOpen, setGitlabAdvancedOpen] = useState(false);
  const [gitlabUrl, setGitlabUrl] = useState('');
  const [gitlabProjectId, setGitlabProjectId] = useState('');
  const [baseBranch, setBaseBranch] = useState('main');
  const [gitlabToken, setGitlabToken] = useState('');
  const [clearToken, setClearToken] = useState(false);
  const [version, setVersion] = useState<number | null>(null);
  const [localResult, setLocalResult] = useState('');
  const [gitlabResult, setGitlabResult] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const cfg = configQuery.data;
    if (!cfg) return;
    setEnabled(Boolean(cfg.enabled));
    setPlatformEnabled(cfg.platform_enabled !== false);
    setRepoEnabled(cfg.repository_enabled !== false);
    setAutoDraftCode(Boolean(cfg.auto_draft_code));
    setAutoCreateMr(Boolean(cfg.auto_create_mr));
    setModelProfileId(
      cfg.model_profile_id != null ? String(cfg.model_profile_id) : '',
    );
    setLocalRepoPath(String(cfg.local_repo_path ?? ''));
    setLocalBaseBranch(String(cfg.local_base_branch || 'master'));
    setLocalAutoPush(Boolean(cfg.local_auto_push));
    const urlStr = String(cfg.gitlab_url ?? '');
    setGitlabUrl(urlStr);
    setGitlabProjectId(
      cfg.gitlab_project_id != null ? String(cfg.gitlab_project_id) : '',
    );
    setBaseBranch(String(cfg.base_branch ?? 'main'));
    setVersion(typeof cfg.version === 'number' ? cfg.version : null);
    setGitlabToken('');
    setClearToken(false);
    if (cfg.enabled || urlStr || cfg.gitlab_project_id) {
      setGitlabAdvancedOpen(true);
    }
  }, [configQuery.data]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || !configQuery.isSuccess || saveConfig.isPending) return;
    setLocalResult('');
    setGitlabResult('');
    setNotice(null);
    setErrorMsg(null);
    try {
      await saveConfig.mutateAsync({
        enabled,
        platform_enabled: platformEnabled,
        repository_enabled: repoEnabled,
        auto_draft_code: autoDraftCode,
        auto_create_mr: autoCreateMr,
        model_profile_id: modelProfileId ? Number(modelProfileId) : null,
        local_repo_path: localRepoPath.trim(),
        local_base_branch: localBaseBranch.trim() || 'master',
        local_auto_push: localAutoPush,
        gitlab_url: gitlabUrl.trim(),
        gitlab_project_id: gitlabProjectId ? Number(gitlabProjectId) : null,
        base_branch: baseBranch.trim() || 'main',
        ...(clearToken
          ? { clear_gitlab_token: true }
          : gitlabToken.trim()
            ? { gitlab_token: gitlabToken.trim() }
            : {}),
        expected_version: version,
      });
      setGitlabToken('');
      setClearToken(false);
      setNotice('优化反馈自动化配置已保存');
    } catch (err) {
      setErrorMsg(parseProblemDetails(err).message);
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

  if (configQuery.isPending) return <Skeleton className="h-40 w-full" />;

  if (configQuery.isError) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-danger" role="alert">
          {parseProblemDetails(configQuery.error).message}
        </p>
        <Button
          onClick={() => void configQuery.refetch()}
          type="button"
          variant="outline"
        >
          重试
        </Button>
      </Card>
    );
  }

  const models = modelsQuery.data ?? [];

  const hasToken = Boolean(configQuery.data?.has_gitlab_token);
  const isBusy =
    saveConfig.isPending || testLocal.isPending || testGitlab.isPending;

  return (
    <form className="space-y-4 text-sm" onSubmit={handleSave}>
      <fieldset className="space-y-4" disabled={!canEdit || isBusy}>
        <Card aria-labelledby="fb-analysis-heading" role="region">
          <CardHeader>
            <CardTitle id="fb-analysis-heading">AI 分析与草稿</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-4">
            <label
              className="grid w-full max-w-sm gap-1.5"
              htmlFor="fb-cfg-model"
            >
              AI 分析与草稿模型
              <select
                className="h-9 w-full rounded-lg border border-input bg-surface px-2.5"
                id="fb-cfg-model"
                onChange={(event) => setModelProfileId(event.target.value)}
                value={modelProfileId}
              >
                <option value="">跟随系统默认模型</option>
                {modelProfileId &&
                !models.some((model) => String(model.id) === modelProfileId) ? (
                  <option value={modelProfileId}>模型 #{modelProfileId}</option>
                ) : null}
                {models.map((model) => (
                  <option key={String(model.id)} value={String(model.id)}>
                    {String(
                      model.name ?? model.model ?? `#${String(model.id)}`,
                    )}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-h-9 items-center gap-2">
              <input
                checked={autoDraftCode}
                onChange={(event) => setAutoDraftCode(event.target.checked)}
                type="checkbox"
              />
              审核通过后自动生成 AI 修复草稿
            </label>
          </CardContent>
        </Card>

        <Card aria-labelledby="fb-platform-heading" role="region">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle id="fb-platform-heading">本平台 · 本地 Git</CardTitle>
            <label className="flex items-center gap-2">
              <input
                checked={platformEnabled}
                onChange={(event) => setPlatformEnabled(event.target.checked)}
                type="checkbox"
              />
              允许提交平台优化反馈
            </label>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5" htmlFor="fb-local-path">
                本地 Git 仓库路径
                <Input
                  id="fb-local-path"
                  onChange={(event) => setLocalRepoPath(event.target.value)}
                  placeholder="留空自动探测"
                  value={localRepoPath}
                />
              </label>
              <label className="grid gap-1.5" htmlFor="fb-local-branch">
                本地基线分支
                <Input
                  id="fb-local-branch"
                  onChange={(event) => setLocalBaseBranch(event.target.value)}
                  placeholder="master"
                  value={localBaseBranch}
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2">
                <input
                  checked={localAutoPush}
                  onChange={(event) => setLocalAutoPush(event.target.checked)}
                  type="checkbox"
                />
                提交草稿后自动推送分支
              </label>
              <Button
                onClick={() => void runLocalTest()}
                size="sm"
                type="button"
                variant="outline"
              >
                <FlaskConical className="size-3.5" />
                {testLocal.isPending ? '检测中…' : '检测本地仓库'}
              </Button>
            </div>
            {localResult ? (
              <p className="text-success" role="status">
                {localResult}
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card aria-labelledby="fb-gitlab-heading" role="region">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle id="fb-gitlab-heading">业务项目 · GitLab</CardTitle>
            <label className="flex items-center gap-2">
              <input
                checked={repoEnabled}
                onChange={(event) => setRepoEnabled(event.target.checked)}
                type="checkbox"
              />
              允许提交业务项目反馈
            </label>
          </CardHeader>
          <CardContent className="space-y-3">
            {repoEnabled ? (
              <label className="flex items-center gap-2">
                <input
                  checked={autoCreateMr}
                  onChange={(event) => setAutoCreateMr(event.target.checked)}
                  type="checkbox"
                />
                自动创建 GitLab Draft MR
              </label>
            ) : null}

            {repoEnabled || enabled || hasToken ? (
              <div className="max-w-lg space-y-2">
                <label className="block font-medium" htmlFor="fb-cfg-token">
                  GitLab 可写 Token
                </label>
                <SecretInput
                  disabled={clearToken}
                  id="fb-cfg-token"
                  maxLength={512}
                  onChange={(event) => setGitlabToken(event.target.value)}
                  placeholder={
                    hasToken
                      ? '留空保留已保存令牌'
                      : '业务项目留空时尝试复用项目凭据'
                  }
                  secretLabel=" GitLab Token"
                  value={gitlabToken}
                />
                {hasToken ? (
                  <label className="flex items-center gap-2">
                    <input
                      checked={clearToken}
                      onChange={(event) => {
                        setClearToken(event.target.checked);
                        if (event.target.checked) setGitlabToken('');
                      }}
                      type="checkbox"
                    />
                    清空已保存的 GitLab Token
                  </label>
                ) : null}
              </div>
            ) : null}

            <details
              className="rounded-lg border border-border px-3 py-2"
              onToggle={(event) =>
                setGitlabAdvancedOpen(event.currentTarget.open)
              }
              open={gitlabAdvancedOpen}
            >
              <summary className="cursor-pointer font-medium">
                平台远程联动
              </summary>
              <div className="mt-3 space-y-3">
                <label className="flex items-center gap-2">
                  <input
                    checked={enabled}
                    onChange={(event) => setEnabled(event.target.checked)}
                    type="checkbox"
                  />
                  本平台改用 GitLab API
                </label>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="grid gap-1.5" htmlFor="fb-gitlab-url">
                    平台 GitLab 地址
                    <Input
                      id="fb-gitlab-url"
                      onChange={(event) => setGitlabUrl(event.target.value)}
                      placeholder="https://gitlab.example.com"
                      value={gitlabUrl}
                    />
                  </label>
                  <label className="grid gap-1.5" htmlFor="fb-gitlab-project">
                    平台 Project ID
                    <Input
                      id="fb-gitlab-project"
                      min={1}
                      onChange={(event) =>
                        setGitlabProjectId(event.target.value)
                      }
                      type="number"
                      value={gitlabProjectId}
                    />
                  </label>
                  <label className="grid gap-1.5" htmlFor="fb-gitlab-branch">
                    平台 GitLab 基线分支
                    <Input
                      id="fb-gitlab-branch"
                      onChange={(event) => setBaseBranch(event.target.value)}
                      placeholder="main"
                      value={baseBranch}
                    />
                  </label>
                </div>
                <Button
                  onClick={() => void runGitlabTest()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <FlaskConical className="size-3.5" />
                  {testGitlab.isPending ? '测试中…' : '测试 GitLab 连通'}
                </Button>
                {gitlabResult ? (
                  <p className="text-success" role="status">
                    {gitlabResult}
                  </p>
                ) : null}
              </div>
            </details>
          </CardContent>
        </Card>
      </fieldset>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {notice ? (
          <p className="text-success" role="status">
            {notice}
          </p>
        ) : null}
        {errorMsg ? (
          <p className="text-danger" role="alert">
            {errorMsg}
          </p>
        ) : null}
        {canEdit ? (
          <Button disabled={isBusy} type="submit">
            <Save className="size-4" />
            {saveConfig.isPending ? '保存中…' : '保存反馈联动配置'}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
