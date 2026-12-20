'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import { parseProblemDetails } from '@/lib/api';
import {
  cancelRepositoryDiscovery,
  createRepositoryDiscovery,
  waitForRepositoryDiscovery,
} from '../api/discovery';
import { useCreateRepositoryMutation } from '../api/mutations';
import {
  discoveredRepositoryBranchesQuery,
  repositoryFeishuTargetsQuery,
} from '../api/queries';
import {
  discoveredRepositorySchema,
  repositoryConnectionSchema,
} from '../schema';

const MAX_BRANCHES = 20;

type RepositoryCreateFormProps = {
  onCancel: () => void;
  onSavingChange: (saving: boolean) => void;
  onSuccess: (createdId?: number) => void;
};

export function RepositoryCreateForm({
  onCancel,
  onSavingChange,
  onSuccess,
}: RepositoryCreateFormProps) {
  const [remoteUrl, setRemoteUrl] = useState('');
  const [gitlabToken, setGitlabToken] = useState('');
  const [discovery, setDiscovery] = useState<{
    sessionId: string;
    repository: ReturnType<typeof discoveredRepositorySchema.parse>;
  } | null>(null);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [revision, setRevision] = useState(0);
  const [selectedBranches, setSelectedBranches] = useState<string[] | null>(
    null,
  );
  const [branchSearch, setBranchSearch] = useState('');
  const [search, setSearch] = useState('');
  const [feishuTargetId, setFeishuTargetId] = useState('');
  const [enablePushes, setEnablePushes] = useState(true);
  const [premergeEnabled, setPremergeEnabled] = useState(true);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const mutation = useCreateRepositoryMutation();
  const feishuQuery = useQuery(repositoryFeishuTargetsQuery());
  const branchesQuery = useInfiniteQuery(
    discoveredRepositoryBranchesQuery(discovery?.sessionId ?? '', search),
  );

  const branchNames = [
    ...new Set(
      branchesQuery.data?.pages.flatMap((page) =>
        page.items.map((branch) => branch.name),
      ),
    ),
  ];
  const defaultBranch = discovery?.repository.target_branch ?? '';
  const branches = selectedBranches ?? [];
  const isReady = Boolean(discovery && branches.length > 0);
  const canDiscover = repositoryConnectionSchema.safeParse({
    remote_url: remoteUrl,
    gitlab_token: gitlabToken,
  }).success;

  useEffect(() => {
    const input = repositoryConnectionSchema.safeParse({
      remote_url: remoteUrl,
      gitlab_token: gitlabToken,
    });
    if (!input.success) return;
    const controller = new AbortController();
    let sessionId: string | undefined;

    const timer = setTimeout(
      async () => {
        setIsDiscovering(true);
        try {
          const queued = await createRepositoryDiscovery(input.data);
          if (controller.signal.aborted) {
            void cancelRepositoryDiscovery(queued.session_id).catch(
              () => undefined,
            );
            return;
          }
          sessionId = queued.session_id;
          const result = await waitForRepositoryDiscovery(
            queued.id,
            controller.signal,
          );
          if (!controller.signal.aborted) {
            setDiscovery({
              sessionId,
              repository: discoveredRepositorySchema.parse(result),
            });
          }
        } catch (error) {
          if (!controller.signal.aborted) {
            setDiscoveryError(parseProblemDetails(error).message);
          }
        } finally {
          if (!controller.signal.aborted) setIsDiscovering(false);
        }
      },
      revision > 0 ? 300 : 650,
    );

    return () => {
      clearTimeout(timer);
      controller.abort();
      if (sessionId)
        void cancelRepositoryDiscovery(sessionId).catch(() => undefined);
    };
  }, [remoteUrl, gitlabToken, revision]);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(branchSearch.trim()), 300);
    return () => clearTimeout(timer);
  }, [branchSearch]);

  const isDefaultBranchVerified = branchNames.includes(defaultBranch);
  useEffect(() => {
    if (defaultBranch && isDefaultBranchVerified) {
      setSelectedBranches((current) => current ?? [defaultBranch]);
    }
  }, [defaultBranch, isDefaultBranchVerified]);

  function resetDiscovery() {
    setDiscovery(null);
    setSelectedBranches(null);
    setBranchSearch('');
    setSearch('');
    setIsDiscovering(false);
    setDiscoveryError(null);
    setFormError(null);
  }

  function toggleBranch(branch: string) {
    setSelectedBranches((current) => {
      const selected = current ?? [];
      return selected.includes(branch)
        ? selected.filter((item) => item !== branch)
        : [...selected, branch];
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!discovery || !isReady || mutation.isPending) return;
    setFormError(null);
    onSavingChange(true);
    try {
      const created = await mutation.mutateAsync({
        ...discovery.repository,
        remote_url: remoteUrl.trim(),
        gitlab_token: gitlabToken.trim(),
        query_session_id: discovery.sessionId,
        target_branch: branches[0],
        target_branches: branches,
        feishu_target_id: feishuTargetId ? Number(feishuTargetId) : null,
        enable_merge_requests: false,
        enable_default_branch_pushes: enablePushes,
        premerge_enabled: premergeEnabled,
      });
      const createdId = Number(created?.id ?? 0);
      onSuccess(createdId > 0 ? createdId : undefined);
    } catch (error) {
      setFormError(parseProblemDetails(error).message);
    } finally {
      onSavingChange(false);
      mutation.reset();
    }
  }

  return (
    <form className="space-y-4" onSubmit={handleSubmit}>
      <fieldset className="space-y-3.5 px-6" disabled={mutation.isPending}>
        <section className="space-y-3 rounded-lg border border-border p-4">
          <header className="flex flex-wrap items-center justify-between gap-1">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <span className="grid size-5 place-items-center rounded-full bg-accent/10 text-xs text-accent">
                1
              </span>
              连接与识别仓库
            </h3>
            <span className="text-xs text-muted">
              识别成功后自动拉取分支列表
            </span>
          </header>
          <div className="space-y-1">
            <div className="flex items-center gap-0.5">
              <label className="text-xs font-medium" htmlFor="new-repo-url">
                仓库地址
              </label>
              <span aria-hidden="true" className="text-xs text-danger">
                *
              </span>
            </div>
            <Input
              className="h-10 rounded-md border-input bg-surface"
              id="new-repo-url"
              type="url"
              required
              value={remoteUrl}
              placeholder="https://gitlab.example.com/team/project.git"
              onChange={(event) => {
                resetDiscovery();
                setRemoteUrl(event.target.value);
              }}
            />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
              <div className="flex items-center gap-0.5">
                <label className="font-medium" htmlFor="new-repo-token">
                  GitLab Token
                </label>
                <span aria-hidden="true" className="text-xs text-danger">
                  *
                </span>
              </div>
              <span className="text-muted">需 read_repository 与 api 权限</span>
            </div>
            <SecretInput
              className="h-10 rounded-md border-input bg-surface"
              id="new-repo-token"
              secretLabel=" GitLab Token"
              required
              value={gitlabToken}
              placeholder="填写项目访问 Token"
              onChange={(event) => {
                resetDiscovery();
                setGitlabToken(event.target.value);
              }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-secondary/40 px-3 py-2">
            <span className="text-xs" role="status">
              {discovery?.repository.name ??
                (isDiscovering
                  ? '正在识别仓库…'
                  : '填写仓库地址与 Token 后将自动校验并识别项目')}
            </span>
            <Button
              disabled={!canDiscover || isDiscovering}
              onClick={() => {
                resetDiscovery();
                setRevision((value) => value + 1);
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              重新获取
            </Button>
          </div>
          {discoveryError ? (
            <p className="text-xs text-danger" role="alert">
              {discoveryError}
            </p>
          ) : null}
        </section>

        <section className="space-y-3 rounded-lg border border-border p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <span className="grid size-5 place-items-center rounded-full bg-secondary text-xs text-muted">
              2
            </span>
            分支、通知与评审触发
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                <div className="flex items-center gap-0.5">
                  <label className="font-medium" htmlFor="new-repo-branches">
                    目标分支
                  </label>
                  <span aria-hidden="true" className="text-xs text-danger">
                    *
                  </span>
                </div>
                {!discovery ? (
                  <span className="text-accent">需先完成第 1 步识别</span>
                ) : null}
              </div>
              <Input
                id="new-repo-branches"
                disabled={!discovery}
                type="search"
                placeholder={`搜索并选择目标分支（最多 ${MAX_BRANCHES} 个）`}
                value={branchSearch}
                onChange={(event) => setBranchSearch(event.target.value)}
              />
              {discovery ? (
                <fieldset
                  aria-label="可选分支"
                  className="max-h-36 space-y-1 overflow-y-auto rounded-md border border-border p-2"
                >
                  {[...new Set([...branches, ...branchNames])].map((branch) => (
                    <label
                      className="flex items-center gap-2 text-xs"
                      key={branch}
                    >
                      <input
                        checked={branches.includes(branch)}
                        disabled={
                          branches.length >= MAX_BRANCHES &&
                          !branches.includes(branch)
                        }
                        onChange={() => toggleBranch(branch)}
                        type="checkbox"
                      />
                      {branch}
                    </label>
                  ))}
                  {branchesQuery.isFetching ? (
                    <p className="text-xs text-muted" role="status">
                      正在读取分支…
                    </p>
                  ) : null}
                  {branchesQuery.isError ? (
                    <div className="space-y-1">
                      <p className="text-xs text-danger" role="alert">
                        {parseProblemDetails(branchesQuery.error).message}
                      </p>
                      <Button
                        onClick={() => void branchesQuery.refetch()}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        重试分支查询
                      </Button>
                    </div>
                  ) : null}
                  {!branchesQuery.isFetching &&
                  !branchesQuery.isError &&
                  branchNames.length === 0 ? (
                    <p className="text-xs text-muted">未找到分支</p>
                  ) : null}
                  {branchesQuery.hasNextPage ? (
                    <Button
                      disabled={branchesQuery.isFetching}
                      onClick={() => void branchesQuery.fetchNextPage()}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      加载更多分支
                    </Button>
                  ) : null}
                </fieldset>
              ) : null}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                <label className="font-medium" htmlFor="new-repo-feishu">
                  飞书配置
                </label>
                {feishuQuery.isSuccess && feishuQuery.data.length === 0 ? (
                  <Link className="text-accent" href="/settings?tab=feishu">
                    新增通道
                  </Link>
                ) : null}
              </div>
              <select
                className="h-10 w-full rounded-md border border-input bg-surface px-2.5 text-sm"
                id="new-repo-feishu"
                onChange={(event) => setFeishuTargetId(event.target.value)}
                value={feishuTargetId}
              >
                <option value="">暂不关联</option>
                {(feishuQuery.data ?? []).map((target) => (
                  <option key={String(target.id)} value={String(target.id)}>
                    {String(target.name ?? '')}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
            <span className="font-semibold" id="new-repo-trigger">
              评审触发方式
            </span>
            <span className="text-muted">同版本合入自动复用合并前任务</span>
          </div>
          <fieldset
            className="flex flex-wrap gap-5 text-sm"
            aria-labelledby="new-repo-trigger"
          >
            <label className="flex items-center gap-2">
              <input
                checked={premergeEnabled}
                className="size-5 accent-primary"
                onChange={(event) => setPremergeEnabled(event.target.checked)}
                type="checkbox"
              />
              合并前 MR 评审
            </label>
            <label className="flex items-center gap-2">
              <input
                checked={enablePushes}
                className="size-5 accent-primary"
                onChange={(event) => setEnablePushes(event.target.checked)}
                type="checkbox"
              />
              目标分支 Push 评审
            </label>
          </fieldset>
        </section>
      </fieldset>

      {formError ? (
        <p className="px-6 text-xs text-danger" role="alert">
          {formError}
        </p>
      ) : null}
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-6 py-3">
        <span className="text-xs text-muted" role="status">
          {isReady ? '' : '请先完成仓库识别并选择至少 1 个目标分支'}
        </span>
        <div className="ml-auto flex gap-2">
          <Button
            disabled={mutation.isPending}
            onClick={onCancel}
            type="button"
            variant="outline"
          >
            取消
          </Button>
          <Button disabled={!isReady || mutation.isPending} type="submit">
            {mutation.isPending ? '保存中…' : '保存仓库'}
          </Button>
        </div>
      </footer>
    </form>
  );
}
