'use client';

import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Info,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { CopyButton } from '@/components/shared/copy-button';
import { RowActionsMenu } from '@/components/shared/row-actions-menu';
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import {
  StackedTableCell,
  Table,
  TableBody,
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
  repositoryFeishuTargetsQuery,
  repositoryReadinessQuery,
  serviceAddressesQuery,
} from '../api/queries';
import type { RepositoryItem } from '../schema';
import {
  type RepoConfigSection,
  RepositoryConfigSheet,
} from './repository-config-sheet';
import { RepositoryAccessToken } from './repository-access-token';
import { RepositoryCreateForm } from './repository-create-form';

const READINESS = {
  ready: { label: '已验证', variant: 'success' },
  needs_check: { label: '待重新测试', variant: 'warning' },
  paused: { label: '已暂停', variant: 'secondary' },
  unknown: { label: '待确认 / 未知', variant: 'secondary' },
} as const;

function readinessStatus(value: unknown): keyof typeof READINESS {
  if (value === 'ready' || value === 'needs_check' || value === 'paused')
    return value;
  return 'unknown';
}

const PAGE_SIZES = [25, 50, 100];

/** 仓库接入列表：待检提示条、可折叠 Webhook 指引、三态计数筛选、6 列表格、接入信息抽屉与 820px 五标签配置弹窗。 */
export function RepositoriesTable() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();

  const keyword = searchParams.get('repo_q') ?? '';
  const [keywordDraft, setKeywordDraft] = useState(keyword);
  useEffect(() => setKeywordDraft(keyword), [keyword]);
  const statusFilter = searchParams.get('repo_status') ?? 'all';
  const readinessParam = searchParams.get('repo_readiness') ?? 'all';
  const readinessFilter =
    readinessParam === 'all' ? 'all' : readinessStatus(readinessParam);
  const feishuFilter = searchParams.get('repo_target') ?? 'all';
  const page = Math.max(1, Number(searchParams.get('repo_page')) || 1);
  const requestedPageSize = Number(searchParams.get('repo_page_size'));
  const pageSize = PAGE_SIZES.includes(requestedPageSize)
    ? requestedPageSize
    : 25;
  const [guideOpen, setGuideOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [isCreateSaving, setIsCreateSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<RepositoryItem | null>(null);
  const [accessRepo, setAccessRepo] = useState<RepositoryItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const listQuery = useQuery(repositoriesListQuery());
  const readinessQuery = useQuery(repositoryReadinessQuery());
  const addressesQuery = useQuery(serviceAddressesQuery());
  const feishuTargetsQuery = useQuery(repositoryFeishuTargetsQuery());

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
    'connection') as RepoConfigSection;
  const activeRepo = useMemo(() => {
    if (!selectedRepoIdParam || !/^\d+$/.test(selectedRepoIdParam)) return null;
    const id = Number(selectedRepoIdParam);
    return items.find((item) => item.id === id) ?? null;
  }, [items, selectedRepoIdParam]);

  function openRepoConfig(
    repoId: number,
    section: RepoConfigSection = 'connection',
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

  const enabledCount = useMemo(
    () => items.filter((r) => r.enabled !== false).length,
    [items],
  );
  const disabledCount = items.length - enabledCount;
  function updateListParam(key: string, value: string) {
    const next = new URLSearchParams(searchParams.toString());
    if (key !== 'repo_page') next.delete('repo_page');
    if (!value || (value === 'all' && key !== 'repo_q')) next.delete(key);
    else next.set(key, value);
    const query = next.toString();
    router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  const pendingChecks = items.filter(
    (repo) =>
      repo.enabled !== false &&
      readinessStatus(readinessMap.get(repo.id)?.status) === 'needs_check',
  );
  const firstPendingCheck = pendingChecks[0];

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return items.filter((repo) => {
      if (statusFilter === 'enabled' && repo.enabled === false) return false;
      if (statusFilter === 'disabled' && repo.enabled !== false) return false;
      const readyStatus = readinessStatus(readinessMap.get(repo.id)?.status);
      if (readinessFilter !== 'all' && readyStatus !== readinessFilter)
        return false;

      const targetId = repo.feishu_target_id ?? repo.notification_target_id;
      if (feishuFilter === 'none' && targetId != null) return false;
      if (
        feishuFilter !== 'all' &&
        feishuFilter !== 'none' &&
        String(targetId) !== feishuFilter
      )
        return false;

      if (!kw) return true;
      const haystack = [
        repo.name ?? '',
        repo.gitlab_project_path ?? '',
        repo.path_with_namespace ?? '',
        String(repo.project_id ?? ''),
        String(repo.id),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(kw);
    });
  }, [
    items,
    keyword,
    statusFilter,
    readinessFilter,
    feishuFilter,
    readinessMap,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize,
  );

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
      <div className="flex flex-col items-start justify-between gap-3 border-b border-border pb-5 sm:flex-row">
        <h1 className="text-2xl font-bold tracking-tight">项目配置</h1>

        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="ghost">
            <Link href="/onboarding">接入清单</Link>
          </Button>
          {session.canEdit ? (
            <Button onClick={() => setCreateOpen(true)} size="sm">
              <Plus className="size-4" />
              添加仓库
            </Button>
          ) : null}
        </div>
      </div>
      {/* 待诊断提示横幅 */}
      {firstPendingCheck ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2.5 text-xs text-foreground">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0 text-warning" />
            <span>
              <strong>{pendingChecks.length}</strong>{' '}
              个启用中的项目尚未验证当前连接配置。
            </span>
          </div>
          <Button
            onClick={() => openRepoConfig(firstPendingCheck.id, 'diagnosis')}
            size="sm"
            variant="outline"
          >
            查看接入诊断
          </Button>
        </div>
      ) : null}

      {/* 可折叠 GitLab Webhook 配置指引 */}
      <div className="rounded-xl border border-border bg-surface px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-col items-start gap-2 md:flex-row md:items-center">
            <span className="font-medium text-foreground">GitLab 回调地址</span>
            <code className="max-w-full break-all rounded bg-secondary px-2 py-0.5 font-mono text-[11px] text-foreground">
              {webhookCallbackUrl}
            </code>
          </div>
          <div className="flex items-center gap-2">
            <CopyButton label="复制地址" value={webhookCallbackUrl} />
            <Button
              aria-expanded={guideOpen}
              onClick={() => setGuideOpen((prev) => !prev)}
              size="sm"
              type="button"
              variant="ghost"
            >
              {guideOpen ? (
                <ChevronUp className="mr-1 size-3.5" />
              ) : (
                <ChevronDown className="mr-1 size-3.5" />
              )}
              配置指引
            </Button>
          </div>
        </div>
        {guideOpen ? (
          <ol className="mt-3 list-decimal space-y-1 border-t border-border pt-3 pl-5 text-muted">
            <li>
              在 GitLab 仓库进入 <strong>Settings → Webhooks</strong>，URL
              填入上方回调地址。
            </li>
            <li>
              在下方表格点击对应项目的 <strong>接入信息</strong> 复制该仓库专属
              Secret Token。
            </li>
            <li>
              勾选 <strong>Merge request events</strong>
              （若启用直推评审则同时勾选 Push events）并保存测试。
            </li>
          </ol>
        ) : null}
      </div>

      {actionError ? (
        <div
          className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {actionError}
        </div>
      ) : null}

      <Card className="rounded-lg p-3 md:p-4">
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex max-w-full flex-wrap items-center gap-1 rounded-lg bg-secondary/60 p-1">
              {(
                [
                  ['all', '全部', items.length],
                  ['enabled', '接收已启用', enabledCount],
                  ['disabled', '接收已暂停', disabledCount],
                ] as const
              ).map(([val, label, count]) => (
                <Button
                  key={val}
                  aria-pressed={statusFilter === val}
                  onClick={() => updateListParam('repo_status', val)}
                  size="sm"
                  type="button"
                  className="h-10"
                  variant={statusFilter === val ? 'default' : 'ghost'}
                >
                  {label}
                  <span className="ml-1.5 rounded bg-black/10 px-1 text-[11px]">
                    {count}
                  </span>
                </Button>
              ))}
            </div>

            <form
              className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 md:flex md:w-auto"
              onSubmit={(event) => {
                event.preventDefault();
                updateListParam('repo_q', keywordDraft.trim());
              }}
            >
              <Input
                aria-label="搜索仓库"
                className="h-10 w-full rounded-md border-input bg-surface text-sm md:w-52"
                onChange={(event) => setKeywordDraft(event.target.value)}
                placeholder="搜索仓库名、路径或 ID"
                value={keywordDraft}
              />
              <Button size="sm" type="submit" variant="outline">
                搜索
              </Button>
              <select
                aria-label="接入状态筛选"
                className="col-span-2 h-10 w-full rounded-md border border-input bg-surface px-2.5 text-sm md:w-auto"
                onChange={(event) =>
                  updateListParam('repo_readiness', event.target.value)
                }
                value={readinessFilter}
              >
                <option value="all">全部接入状态</option>
                {Object.entries(READINESS).map(([status, { label }]) => (
                  <option key={status} value={status}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label="飞书配置筛选"
                className="col-span-2 h-10 w-full rounded-md border border-input bg-surface px-2.5 text-sm md:w-auto"
                onChange={(event) =>
                  updateListParam('repo_target', event.target.value)
                }
                value={feishuFilter}
              >
                <option value="all">全部飞书通道</option>
                <option value="none">未配置</option>
                {feishuFilter !== 'all' &&
                feishuFilter !== 'none' &&
                !feishuTargetsQuery.data?.some(
                  (target) => String(target.id) === feishuFilter,
                ) ? (
                  <option value={feishuFilter}>飞书通道 #{feishuFilter}</option>
                ) : null}
                {(feishuTargetsQuery.data ?? []).map((target) => (
                  <option key={String(target.id)} value={String(target.id)}>
                    {String(target.name ?? '')}
                  </option>
                ))}
              </select>
            </form>
          </div>

          {listQuery.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : listQuery.isError ? (
            <div className="py-8 text-center text-sm text-danger" role="alert">
              读取仓库列表失败。
            </div>
          ) : pageItems.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted">
              暂无符合条件的已接入项目。
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table className="block md:table">
                <TableHeader className="hidden md:table-header-group">
                  <TableRow className="bg-secondary">
                    <TableHead>仓库 / 目标分支</TableHead>
                    <TableHead>评审触发</TableHead>
                    <TableHead>连接验证</TableHead>
                    <TableHead>飞书配置</TableHead>
                    <TableHead>Webhook 接收</TableHead>
                    <TableHead>操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="block md:table-row-group">
                  {pageItems.map((repo) => {
                    const ready = readinessMap.get(repo.id);
                    const readiness = READINESS[readinessStatus(ready?.status)];
                    const isEnabled = repo.enabled !== false;
                    const pathDisplay =
                      repo.gitlab_project_path ??
                      String(repo.path_with_namespace ?? '—');
                    const branches =
                      Array.isArray(repo.target_branches) &&
                      repo.target_branches.length > 0
                        ? repo.target_branches
                        : [repo.target_branch ?? repo.default_branch ?? 'main'];
                    const feishuLabel =
                      repo.notification_target_name ??
                      ((repo as Record<string, unknown>).feishu_target_name as
                        | string
                        | undefined) ??
                      (repo.notification_target_id ||
                      (repo as Record<string, unknown>).feishu_target_id
                        ? '已绑定群机器人'
                        : null);

                    return (
                      <TableRow
                        className="block py-2 md:table-row md:py-0"
                        key={repo.id}
                      >
                        <StackedTableCell label="仓库 / 目标分支">
                          <div className="font-medium text-foreground">
                            {repo.name}
                          </div>
                          <div
                            className="mt-2 flex flex-wrap gap-1"
                            title={pathDisplay}
                          >
                            {branches.map((b) => (
                              <Badge key={b} variant="outline">
                                {b}
                              </Badge>
                            ))}
                          </div>
                        </StackedTableCell>
                        <StackedTableCell label="评审触发">
                          <div className="flex flex-wrap gap-1">
                            {repo.enable_merge_requests ? (
                              <Badge variant="secondary">合并后 MR</Badge>
                            ) : null}
                            {repo.enable_default_branch_pushes ? (
                              <Badge variant="secondary">目标分支 Push</Badge>
                            ) : null}
                            {repo.premerge_enabled ? (
                              <Badge variant="outline">合并前 MR</Badge>
                            ) : null}
                            {!repo.enable_merge_requests &&
                            !repo.enable_default_branch_pushes &&
                            !repo.premerge_enabled ? (
                              <Badge variant="secondary">未启用</Badge>
                            ) : null}
                          </div>
                        </StackedTableCell>
                        <StackedTableCell label="连接验证">
                          <button
                            onClick={() => openRepoConfig(repo.id, 'diagnosis')}
                            type="button"
                          >
                            <Badge variant={readiness.variant}>
                              {readiness.label}
                            </Badge>
                          </button>
                        </StackedTableCell>
                        <StackedTableCell label="飞书配置" className="text-xs">
                          {feishuLabel ? (
                            <Badge variant="secondary">{feishuLabel}</Badge>
                          ) : (
                            <span className="text-muted">未配置</span>
                          )}
                        </StackedTableCell>
                        <StackedTableCell>
                          <button
                            aria-checked={isEnabled}
                            aria-label={`${repo.name} 接收 webhook`}
                            className="inline-flex items-center gap-2 whitespace-nowrap text-xs"
                            disabled={!session.canEdit || updateRepo.isPending}
                            onClick={() => void handleToggleEnabled(repo)}
                            role="switch"
                            type="button"
                          >
                            <span
                              className={cn(
                                'flex h-[22px] w-11 items-center rounded-full px-0.5',
                                isEnabled
                                  ? 'justify-end bg-primary'
                                  : 'bg-muted/40',
                              )}
                              aria-hidden="true"
                            >
                              <span className="size-[18px] rounded-full bg-white shadow-sm" />
                            </span>
                            {isEnabled ? '已启用' : '已暂停'}
                          </button>
                        </StackedTableCell>
                        <StackedTableCell label="操作">
                          <div className="flex items-center gap-1">
                            <Button
                              aria-label={`编辑 ${repo.name}`}
                              onClick={() =>
                                openRepoConfig(repo.id, 'connection')
                              }
                              size="icon"
                              variant="ghost"
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                            <Button
                              aria-label="接入信息"
                              onClick={() => setAccessRepo(repo)}
                              size="icon"
                              variant="ghost"
                            >
                              <Info className="size-3.5" />
                            </Button>
                            {session.canEdit ? (
                              <RowActionsMenu label={`${repo.name} 更多操作`}>
                                {(close) => (
                                  <Button
                                    aria-label={`删除仓库 ${repo.name}`}
                                    onClick={() => {
                                      close();
                                      setDeleteTarget(repo);
                                    }}
                                    size="sm"
                                    variant="ghost"
                                  >
                                    <Trash2 className="size-3.5 text-danger" />
                                    删除
                                  </Button>
                                )}
                              </RowActionsMenu>
                            ) : null}
                          </div>
                        </StackedTableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          {filtered.length > 0 ? (
            <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
              <span>
                共{' '}
                <strong className="text-foreground">{filtered.length}</strong>{' '}
                个项目 · 第 {safePage} / {totalPages} 页
              </span>
              <div className="flex gap-2">
                <Button
                  disabled={safePage <= 1}
                  onClick={() =>
                    updateListParam('repo_page', String(safePage - 1))
                  }
                  size="sm"
                  variant="outline"
                >
                  上一页
                </Button>
                <Button
                  disabled={safePage >= totalPages}
                  onClick={() =>
                    updateListParam('repo_page', String(safePage + 1))
                  }
                  size="sm"
                  variant="outline"
                >
                  下一页
                </Button>
                <select
                  aria-label="每页项目数"
                  className="h-8 rounded-lg border border-input bg-surface px-2 text-xs"
                  onChange={(event) =>
                    updateListParam('repo_page_size', event.target.value)
                  }
                  value={pageSize}
                >
                  {PAGE_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size} 条/页
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* 820px 居中 5 标签配置弹窗 */}
      <RepositoryConfigSheet
        canEdit={session.canEdit}
        connectionVerified={Boolean(
          activeRepo && readinessMap.get(activeRepo.id)?.status === 'ready',
        )}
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

      {/* 独立「接入信息」抽屉 */}
      <Sheet
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setAccessRepo(null);
        }}
        open={accessRepo !== null}
      >
        <SheetContent className="max-w-[378px] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{accessRepo?.name} · 接入信息</SheetTitle>
            <SheetDescription className="sr-only">
              查看或复制此 GitLab 项目的 Webhook Token。
            </SheetDescription>
          </SheetHeader>
          {accessRepo ? (
            <div className="space-y-3 border-t border-border pt-4 text-sm">
              <RepositoryAccessToken
                key={accessRepo.id}
                repositoryId={accessRepo.id}
              />
              <p>
                最近 Token 验证：
                {String(
                  accessRepo.last_webhook_at ??
                    readinessMap.get(accessRepo.id)?.last_webhook_at ??
                    '—',
                )}
              </p>
              {accessRepo.webhook_url &&
              accessRepo.webhook_url !== webhookCallbackUrl ? (
                <div className="flex flex-wrap items-center gap-2">
                  <code className="min-w-0 break-all text-xs">
                    {accessRepo.webhook_url}
                  </code>
                  <CopyButton
                    label="复制回调地址"
                    value={accessRepo.webhook_url}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* 新增仓库 650px 两步弹窗，创建后自动打开 5 标签编辑弹窗 */}
      <Dialog
        onOpenChange={(open) => {
          if (!isCreateSaving) setCreateOpen(open);
        }}
        open={createOpen}
      >
        <DialogContent className="max-h-[calc(100dvh-40px)] max-w-[650px] gap-4 overflow-y-auto rounded-lg p-0 sm:min-h-[min(651px,85dvh)]">
          <DialogHeader className="border-b border-border px-6 py-6 pr-14">
            <DialogTitle>添加 GitLab 仓库</DialogTitle>
            <DialogDescription className="sr-only">
              识别 GitLab 仓库后选择要接入评审的目标分支。
            </DialogDescription>
          </DialogHeader>
          <RepositoryCreateForm
            onCancel={() => setCreateOpen(false)}
            onSavingChange={setIsCreateSaving}
            onSuccess={(createdId) => {
              setCreateOpen(false);
              if (createdId) openRepoConfig(createdId, 'connection');
            }}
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
