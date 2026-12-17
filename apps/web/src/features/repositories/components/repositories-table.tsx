'use client';

import { useQuery } from '@tanstack/react-query';
import { Plus, RefreshCw, Settings2, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { CopyButton } from '@/components/shared/copy-button';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
  useDeleteRepositoryMutation,
  useUpdateRepositoryMutation,
} from '../api/mutations';
import {
  repositoriesListQuery,
  repositoryReadinessQuery,
  serviceAddressesQuery,
} from '../api/queries';
import type { RepositoryItem } from '../schema';
import {
  type RepoConfigSection,
  RepositoryConfigSheet,
} from './repository-config-sheet';
import { RepositoryCreateForm } from './repository-create-form';

/** 仓库接入列表：全局 Webhook 回调复制条、就绪度轮询、筛选、行内启停、5 标签配置与删除。 */
export function RepositoriesTable() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();

  const [keyword, setKeyword] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'enabled' | 'disabled'
  >('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<RepositoryItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const listQuery = useQuery(repositoriesListQuery());
  const readinessQuery = useQuery(repositoryReadinessQuery());
  const addressesQuery = useQuery(serviceAddressesQuery());

  const updateRepo = useUpdateRepositoryMutation();
  const deleteRepo = useDeleteRepositoryMutation();

  const items = listQuery.data ?? [];
  const readinessMap = useMemo(() => {
    const map = new Map<number, Record<string, unknown>>();
    for (const row of readinessQuery.data ?? []) {
      const id = Number(row.repository_id ?? row.id ?? 0);
      if (id > 0) map.set(id, row);
    }
    return map;
  }, [readinessQuery.data]);

  const webhookCallbackUrl = String(
    addressesQuery.data?.webhook_url ??
      addressesQuery.data?.gitlab_webhook_url ??
      'http://127.0.0.1:8781/webhooks/gitlab',
  );

  const selectedRepoIdParam = searchParams.get('repository');
  const sectionParam = (searchParams.get('section') ??
    'basic') as RepoConfigSection;
  const activeRepo = useMemo(() => {
    if (!selectedRepoIdParam || !/^\d+$/.test(selectedRepoIdParam)) return null;
    const id = Number(selectedRepoIdParam);
    return items.find((item) => item.id === id) ?? null;
  }, [items, selectedRepoIdParam]);

  function openRepoConfig(
    repoId: number,
    section: RepoConfigSection = 'basic',
  ) {
    const next = new URLSearchParams(searchParams.toString());
    next.set('repository', String(repoId));
    next.set('section', section);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }

  function closeRepoConfig() {
    const next = new URLSearchParams(searchParams.toString());
    next.delete('repository');
    next.delete('section');
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return items.filter((repo) => {
      if (statusFilter === 'enabled' && repo.enabled === false) return false;
      if (statusFilter === 'disabled' && repo.enabled !== false) return false;
      if (!kw) return true;
      const haystack = [
        repo.name ?? '',
        repo.gitlab_project_path ?? '',
        repo.path_with_namespace ?? '',
        String(repo.id),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(kw);
    });
  }, [items, keyword, statusFilter]);

  async function handleToggleEnabled(repo: RepositoryItem) {
    setActionError(null);
    try {
      await updateRepo.mutateAsync({
        repositoryId: repo.id,
        body: { enabled: repo.enabled === false },
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '切换项目状态失败');
    }
  }

  async function handleDeleteConfirm() {
    if (!deleteTarget) return;
    setActionError(null);
    try {
      await deleteRepo.mutateAsync(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '删除项目失败');
    }
  }

  return (
    <div className="space-y-4">
      {/* 全局 Webhook 回调地址条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-foreground">
            全局 GitLab Webhook 回调地址：
          </span>
          <code className="rounded bg-secondary px-2 py-0.5 font-mono text-[11px] text-foreground">
            {webhookCallbackUrl}
          </code>
          <CopyButton label="复制地址" value={webhookCallbackUrl} />
        </div>
        <Button asChild size="sm" variant="link">
          <Link href="/onboarding">打开接入向导 →</Link>
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="搜索仓库"
            className="h-9 w-56 text-xs"
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="按项目名称或路径搜索…"
            value={keyword}
          />
          <select
            aria-label="启用状态筛选"
            className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
            onChange={(e) =>
              setStatusFilter(e.target.value as 'all' | 'enabled' | 'disabled')
            }
            value={statusFilter}
          >
            <option value="all">全部状态</option>
            <option value="enabled">已启用</option>
            <option value="disabled">已停用</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          {session.canEdit ? (
            <Button onClick={() => setCreateOpen(true)} size="sm">
              <Plus className="mr-1.5 size-4" />
              新增仓库
            </Button>
          ) : null}
          <Button
            disabled={listQuery.isFetching}
            onClick={() => void listQuery.refetch()}
            size="sm"
            variant="outline"
          >
            <RefreshCw
              className={`mr-1.5 size-3.5 ${listQuery.isFetching ? 'animate-spin' : ''}`}
            />
            刷新
          </Button>
        </div>
      </div>

      {actionError ? (
        <div
          className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {actionError}
        </div>
      ) : null}

      <Card>
        <CardContent className="pt-5">
          {listQuery.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : listQuery.isError ? (
            <div className="py-8 text-center text-sm text-danger" role="alert">
              读取仓库列表失败。
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted">
              暂无已接入项目。
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>项目名称</TableHead>
                    <TableHead>GitLab 路径</TableHead>
                    <TableHead>就绪度</TableHead>
                    <TableHead>启用状态</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((repo) => {
                    const ready = readinessMap.get(repo.id);
                    const readyStatus = String(ready?.status ?? '');
                    const isEnabled = repo.enabled !== false;
                    const pathDisplay =
                      repo.gitlab_project_path ??
                      String(repo.path_with_namespace ?? '—');

                    return (
                      <TableRow key={repo.id}>
                        <TableCell>
                          <div className="font-medium text-foreground">
                            {repo.name}
                          </div>
                          <div className="text-[11px] text-muted">
                            #{repo.id} · 分支{' '}
                            {Array.isArray(repo.target_branches) &&
                            repo.target_branches.length > 0
                              ? repo.target_branches.join(', ')
                              : (repo.target_branch ??
                                repo.default_branch ??
                                'main')}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted">
                          {pathDisplay}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              readyStatus === 'ready'
                                ? 'success'
                                : readyStatus === 'attention' ||
                                    readyStatus === 'blocked'
                                  ? 'warning'
                                  : 'secondary'
                            }
                          >
                            {readyStatus === 'ready'
                              ? '已就绪'
                              : readyStatus || '待诊断'}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <button
                            className="inline-flex items-center gap-1.5"
                            disabled={!session.canEdit || updateRepo.isPending}
                            onClick={() => void handleToggleEnabled(repo)}
                            type="button"
                          >
                            <Badge
                              variant={isEnabled ? 'success' : 'secondary'}
                            >
                              {isEnabled ? '已启用' : '已停用'}
                            </Badge>
                          </button>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1.5">
                            <Button
                              onClick={() => openRepoConfig(repo.id, 'basic')}
                              size="sm"
                              variant="outline"
                            >
                              <Settings2 className="mr-1 size-3.5" />
                              配置
                            </Button>
                            <Button
                              onClick={() =>
                                openRepoConfig(repo.id, 'diagnostics')
                              }
                              size="sm"
                              variant="ghost"
                            >
                              诊断
                            </Button>
                            {session.canEdit ? (
                              <Button
                                aria-label={`删除仓库 ${repo.name}`}
                                onClick={() => setDeleteTarget(repo)}
                                size="sm"
                                variant="ghost"
                              >
                                <Trash2 className="size-3.5 text-danger" />
                              </Button>
                            ) : null}
                          </div>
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

      <RepositoryConfigSheet
        canEdit={session.canEdit}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeRepoConfig();
        }}
        onSectionChange={(nextSection) => {
          if (activeRepo) openRepoConfig(activeRepo.id, nextSection);
        }}
        repository={activeRepo}
        section={sectionParam}
        webhookCallbackUrl={webhookCallbackUrl}
      />

      <Dialog onOpenChange={setCreateOpen} open={createOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>新增 GitLab 项目</DialogTitle>
            <DialogDescription>
              接入后可立即复制 Webhook Secret 并在 5 标签配置中调整门禁与模型。
            </DialogDescription>
          </DialogHeader>
          <RepositoryCreateForm
            defaultExpanded
            onSuccess={() => setCreateOpen(false)}
          />
        </DialogContent>
      </Dialog>

      <Dialog
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        open={Boolean(deleteTarget)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除项目「{deleteTarget?.name}」</DialogTitle>
            <DialogDescription>
              删除后将停止接收该项目的 Webhook 事件，确认继续？
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setDeleteTarget(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={deleteRepo.isPending}
              onClick={() => void handleDeleteConfirm()}
              type="button"
              variant="destructive"
            >
              {deleteRepo.isPending ? '删除中…' : '确认删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
