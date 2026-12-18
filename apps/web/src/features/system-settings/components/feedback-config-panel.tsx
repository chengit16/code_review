'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, FlaskConical, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useSaveFeedbackConfigMutation,
  useTestFeedbackGitlabMutation,
  useTestFeedbackLocalRepoMutation,
} from '../api/mutations';
import { feedbackConfigQuery, modelProfilesQuery } from '../api/queries';

/** 优化反馈自动化联动配置面板：3 组语义分区（基础开关与模型 / 本地仓库模式 / 可折叠 GitLab 平台仓库高级配置）。 */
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
  const [localBaseBranch, setLocalBaseBranch] = useState('main');
  const [localAutoPush, setLocalAutoPush] = useState(false);
  const [gitlabAdvancedOpen, setGitlabAdvancedOpen] = useState(false);
  const [gitlabUrl, setGitlabUrl] = useState('');
  const [gitlabProjectId, setGitlabProjectId] = useState('');
  const [baseBranch, setBaseBranch] = useState('main');
  const [gitlabToken, setGitlabToken] = useState('');
  const [clearToken, setClearToken] = useState(false);
  const [version, setVersion] = useState<number | null>(null);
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
    setLocalBaseBranch(String(cfg.local_base_branch ?? 'main'));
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
    if (urlStr || cfg.gitlab_project_id) {
      setGitlabAdvancedOpen(true);
    }
  }, [configQuery.data]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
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
        local_base_branch: localBaseBranch.trim() || 'main',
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
      setErrorMsg(
        err instanceof Error
          ? `${err.message}（若提示版本冲突请刷新后重试）`
          : '保存反馈联动配置失败',
      );
    }
  }

  async function runLocalTest() {
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await testLocal.mutateAsync();
      setNotice(String(res.message ?? '本地仓库检测通过'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '本地仓库检测失败');
    }
  }

  async function runGitlabTest() {
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await testGitlab.mutateAsync();
      setNotice(String(res.message ?? 'GitLab 连通测试通过'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'GitLab 连通测试失败');
    }
  }

  const models = modelsQuery.data ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">优化反馈自动化联动</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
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

        {configQuery.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <form className="space-y-4" onSubmit={handleSave}>
            {/* 分组 1：基础开关与模型 */}
            <div className="space-y-3 rounded-lg border border-border bg-secondary/15 p-3.5">
              <div className="font-semibold text-foreground">
                1. 基础开关与模型
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-1.5">
                  <input
                    checked={enabled}
                    disabled={!canEdit}
                    onChange={(e) => setEnabled(e.target.checked)}
                    type="checkbox"
                  />
                  启用反馈自动化联动
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    checked={platformEnabled}
                    disabled={!canEdit}
                    onChange={(e) => setPlatformEnabled(e.target.checked)}
                    type="checkbox"
                  />
                  允许提交平台优化反馈
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    checked={repoEnabled}
                    disabled={!canEdit}
                    onChange={(e) => setRepoEnabled(e.target.checked)}
                    type="checkbox"
                  />
                  允许提交业务项目反馈
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    checked={autoDraftCode}
                    disabled={!canEdit}
                    onChange={(e) => setAutoDraftCode(e.target.checked)}
                    type="checkbox"
                  />
                  审核通过后自动生成 AI 修复草稿
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    checked={autoCreateMr}
                    disabled={!canEdit}
                    onChange={(e) => setAutoCreateMr(e.target.checked)}
                    type="checkbox"
                  />
                  自动创建 GitLab Draft MR
                </label>
              </div>

              <div className="space-y-1">
                <label className="font-medium" htmlFor="fb-cfg-model">
                  自动化分析与草稿模型
                </label>
                <select
                  className="h-9 w-full max-w-sm rounded-lg border border-input bg-surface px-2.5 text-xs"
                  disabled={!canEdit}
                  id="fb-cfg-model"
                  onChange={(e) => setModelProfileId(e.target.value)}
                  value={modelProfileId}
                >
                  <option value="">跟随系统默认模型</option>
                  {models.map((m) => (
                    <option key={String(m.id)} value={String(m.id)}>
                      {String(m.name ?? m.model ?? `#${String(m.id)}`)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* 分组 2：本地仓库模式 */}
            <div className="space-y-2.5 rounded-lg border border-border p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground">
                  2. 本地仓库模式（本平台源码自举优化）
                </span>
                <Button
                  disabled={testLocal.isPending}
                  onClick={() => void runLocalTest()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <FlaskConical className="mr-1 size-3" />
                  检测本地仓库
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  aria-label="本地仓库绝对路径"
                  disabled={!canEdit}
                  onChange={(e) => setLocalRepoPath(e.target.value)}
                  placeholder="/path/to/local/repo"
                  value={localRepoPath}
                />
                <Input
                  aria-label="本地基线分支"
                  disabled={!canEdit}
                  onChange={(e) => setLocalBaseBranch(e.target.value)}
                  placeholder="main"
                  value={localBaseBranch}
                />
              </div>
              <label className="flex items-center gap-1.5">
                <input
                  checked={localAutoPush}
                  disabled={!canEdit}
                  onChange={(e) => setLocalAutoPush(e.target.checked)}
                  type="checkbox"
                />
                本地生成草稿后自动推送分支到远端
              </label>
            </div>

            {/* 分组 3：可折叠 GitLab 平台仓库高级配置 */}
            <div className="rounded-lg border border-border p-3.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  className="flex items-center gap-1.5 font-semibold text-foreground"
                  onClick={() => setGitlabAdvancedOpen((prev) => !prev)}
                  type="button"
                >
                  {gitlabAdvancedOpen ? (
                    <ChevronUp className="size-4 text-muted" />
                  ) : (
                    <ChevronDown className="size-4 text-muted" />
                  )}
                  <span>3. GitLab 平台仓库高级配置（Issue / Draft MR）</span>
                </button>
                <Button
                  disabled={testGitlab.isPending}
                  onClick={() => void runGitlabTest()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <FlaskConical className="mr-1 size-3" />
                  测试 GitLab 连通
                </Button>
              </div>

              {gitlabAdvancedOpen ? (
                <div className="mt-3 space-y-2.5 border-t border-border pt-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Input
                      aria-label="GitLab 地址"
                      disabled={!canEdit}
                      onChange={(e) => setGitlabUrl(e.target.value)}
                      placeholder="https://gitlab.example.com"
                      value={gitlabUrl}
                    />
                    <Input
                      aria-label="GitLab Project ID"
                      disabled={!canEdit}
                      onChange={(e) => setGitlabProjectId(e.target.value)}
                      placeholder="Project ID"
                      type="number"
                      value={gitlabProjectId}
                    />
                    <Input
                      aria-label="目标基线分支"
                      disabled={!canEdit}
                      onChange={(e) => setBaseBranch(e.target.value)}
                      placeholder="main"
                      value={baseBranch}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <Input
                      aria-label="GitLab Token"
                      className="max-w-sm"
                      disabled={!canEdit || clearToken}
                      onChange={(e) => setGitlabToken(e.target.value)}
                      placeholder="留空保持已保存令牌"
                      type="password"
                      value={gitlabToken}
                    />
                    <label className="flex items-center gap-1.5">
                      <input
                        checked={clearToken}
                        disabled={!canEdit}
                        onChange={(e) => setClearToken(e.target.checked)}
                        type="checkbox"
                      />
                      清空已保存的 GitLab Token
                    </label>
                  </div>
                </div>
              ) : null}
            </div>

            {canEdit ? (
              <Button disabled={saveConfig.isPending} size="sm" type="submit">
                <Save className="mr-1.5 size-3.5" />
                {saveConfig.isPending ? '保存中…' : '保存反馈联动配置'}
              </Button>
            ) : null}
          </form>
        )}
      </CardContent>
    </Card>
  );
}
