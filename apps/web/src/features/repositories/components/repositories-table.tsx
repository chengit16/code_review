'use client';

import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  RotateCw,
  Settings2,
  Trash2,
} from 'lucide-react';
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { legacyFetchNoStoreJson } from '@/lib/legacy-api';
import {
  useDeleteRepositoryMutation,
  useRotateWebhookTokenMutation,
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

const PAGE_SIZE = 20;

/** 仓库接入列表：待检提示条、可折叠 Webhook 指引、三态计数筛选、7 列表格、接入信息抽屉与 820px 五标签配置弹窗。 */
export function RepositoriesTable() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();

  const [keyword, setKeyword] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'enabled' | 'disabled'
  >('all');
  const [readinessFilter, setReadinessFilter] = useState<
    'all' | 'ready' | 'attention' | 'unchecked'
  >('all');
  const [feishuFilter, setFeishuFilter] = useState<
    'all' | 'configured' | 'unconfigured'
  >('all');
  const [page, setPage] = useState(1);
  const [guideOpen, setGuideOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [isCreateSaving, setIsCreateSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<RepositoryItem | null>(null);
  const [accessRepo, setAccessRepo] = useState<RepositoryItem | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [accessTokenLoading, setAccessTokenLoading] = useState(false);
  const [accessNotice, setAccessNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const listQuery = useQuery(repositoriesListQuery());
  const readinessQuery = useQuery(repositoryReadinessQuery());
  const addressesQuery = useQuery(serviceAddressesQuery());

  const updateRepo = useUpdateRepositoryMutation();
  const deleteRepo = useDeleteRepositoryMutation();
  const rotateToken = useRotateWebhookTokenMutation();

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
  const pendingCheckCount = useMemo(
    () =>
      items.filter((r) => {
        if (r.enabled === false) return false;
        const st = String(readinessMap.get(r.id)?.status ?? '');
        return st !== 'ready';
      }).length,
    [items, readinessMap],
  );

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return items.filter((repo) => {
      if (statusFilter === 'enabled' && repo.enabled === false) return false;
      if (statusFilter === 'disabled' && repo.enabled !== false) return false;
      const readyStatus = String(readinessMap.get(repo.id)?.status ?? '');
      if (readinessFilter === 'ready' && readyStatus !== 'ready') return false;
      if (
        readinessFilter === 'attention' &&
        readyStatus !== 'attention' &&
        readyStatus !== 'blocked'
      ) {
        return false;
      }
      if (readinessFilter === 'unchecked' && readyStatus !== '') return false;

      const hasFeishu = Boolean(
        repo.notification_target_id ||
          repo.notification_target_name ||
          (repo as Record<string, unknown>).feishu_target_id ||
          (repo as Record<string, unknown>).feishu_webhook_configured,
      );
      if (feishuFilter === 'configured' && !hasFeishu) return false;
      if (feishuFilter === 'unconfigured' && hasFeishu) return false;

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
  }, [
    items,
    keyword,
    statusFilter,
    readinessFilter,
    feishuFilter,
    readinessMap,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE,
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

  async function revealAccessToken(repoId: number) {
    setAccessTokenLoading(true);
    setAccessNotice(null);
    try {
      const payload = await legacyFetchNoStoreJson<{
        webhook_token?: string;
        token?: string;
      }>(`/api/repositories/${repoId}/webhook-token`);
      setAccessToken(payload.webhook_token ?? payload.token ?? '未配置');
    } catch (err) {
      setAccessNotice(err instanceof Error ? err.message : '读取 Secret 失败');
    } finally {
      setAccessTokenLoading(false);
    }
  }

  async function handleRotateAccessToken(repoId: number) {
    setAccessNotice(null);
    try {
      const res = await rotateToken.mutateAsync(repoId);
      setAccessToken(String(res.webhook_token ?? res.token ?? '已轮换'));
      setAccessNotice('Secret Token 已轮换，请立即更新 GitLab Webhook 配置。');
    } catch (err) {
      setAccessNotice(err instanceof Error ? err.message : '轮换令牌失败');
    }
  }

  return (
    <div className="space-y-4">
      {/* 待诊断提示横幅 */}
      {pendingCheckCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2.5 text-xs text-foreground">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0 text-warning" />
            <span>
              当前有 <strong>{pendingCheckCount}</strong>{' '}
              个已启用项目尚未通过全部连通性检测，建议前往接入清单完成核查。
            </span>
          </div>
          <Button asChild size="sm" variant="outline">
            <Link href="/onboarding">打开接入清单</Link>
          </Button>
        </div>
      ) : null}

      {/* 可折叠 GitLab Webhook 配置指引 */}
      <div className="rounded-xl border border-border bg-surface px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">
              全局 GitLab Webhook 回调地址：
            </span>
            <code className="rounded bg-secondary px-2 py-0.5 font-mono text-[11px] text-foreground">
              {webhookCallbackUrl}
            </code>
            <CopyButton label="复制地址" value={webhookCallbackUrl} />
          </div>
          <div className="flex items-center gap-2">
            <Button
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
              Webhook 配置指引
            </Button>
            <Button asChild size="sm" variant="link">
              <Link href="/onboarding">项目接入清单 →</Link>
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

      {/* 三态计数筛选与搜索栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', '全部', items.length],
              ['enabled', '已启用', enabledCount],
              ['disabled', '已停用', disabledCount],
            ] as const
          ).map(([val, label, count]) => (
            <Button
              key={val}
              onClick={() => {
                setStatusFilter(val);
                setPage(1);
              }}
              size="sm"
              type="button"
              variant={statusFilter === val ? 'default' : 'outline'}
            >
              {label}
              <span className="ml-1.5 rounded bg-black/10 px-1 text-[11px]">
                {count}
              </span>
            </Button>
          ))}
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
        <CardContent className="space-y-4 pt-5">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="搜索仓库"
              className="h-9 w-56 text-xs"
              onChange={(e) => {
                setKeyword(e.target.value);
                setPage(1);
              }}
              placeholder="按项目名称或路径搜索…"
              value={keyword}
            />
            <select
              aria-label="就绪度筛选"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
              onChange={(e) => {
                setReadinessFilter(
                  e.target.value as 'all' | 'ready' | 'attention' | 'unchecked',
                );
                setPage(1);
              }}
              value={readinessFilter}
            >
              <option value="all">全部就绪度</option>
              <option value="ready">已就绪</option>
              <option value="attention">需关注/阻断</option>
              <option value="unchecked">待诊断</option>
            </select>
            <select
              aria-label="飞书配置筛选"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
              onChange={(e) => {
                setFeishuFilter(
                  e.target.value as 'all' | 'configured' | 'unconfigured',
                );
                setPage(1);
              }}
              value={feishuFilter}
            >
              <option value="all">全部飞书配置</option>
              <option value="configured">已配置飞书</option>
              <option value="unconfigured">未配置飞书</option>
            </select>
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
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>项目 / 路径</TableHead>
                    <TableHead>目标分支</TableHead>
                    <TableHead>评审触发</TableHead>
                    <TableHead>飞书配置</TableHead>
                    <TableHead>就绪度</TableHead>
                    <TableHead>启用</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageItems.map((repo) => {
                    const ready = readinessMap.get(repo.id);
                    const readyStatus = String(ready?.status ?? '');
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
                      <TableRow key={repo.id}>
                        <TableCell>
                          <div className="font-medium text-foreground">
                            {repo.name}
                          </div>
                          <div className="font-mono text-[11px] text-muted">
                            {pathDisplay}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {branches.map((b) => (
                              <Badge key={b} variant="outline">
                                {b}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {repo.enable_merge_requests !== false ? (
                              <Badge variant="secondary">MR</Badge>
                            ) : null}
                            {repo.enable_default_branch_pushes ? (
                              <Badge variant="secondary">Push</Badge>
                            ) : null}
                            {(repo as Record<string, unknown>)
                              .premerge_enabled ? (
                              <Badge variant="outline">预审</Badge>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          {feishuLabel ? (
                            <Badge variant="secondary">{feishuLabel}</Badge>
                          ) : (
                            <span className="text-muted">未配置</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <button
                            onClick={() => openRepoConfig(repo.id, 'diagnosis')}
                            type="button"
                          >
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
                                : readyStatus === 'attention'
                                  ? '需关注'
                                  : readyStatus === 'blocked'
                                    ? '已阻断'
                                    : '待诊断'}
                            </Badge>
                          </button>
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
                          <div className="flex justify-end gap-1">
                            <Button
                              onClick={() =>
                                openRepoConfig(repo.id, 'connection')
                              }
                              size="sm"
                              variant="outline"
                            >
                              <Settings2 className="mr-1 size-3.5" />
                              编辑
                            </Button>
                            <Button
                              onClick={() => {
                                setAccessRepo(repo);
                                setAccessToken(null);
                                setAccessNotice(null);
                              }}
                              size="sm"
                              variant="ghost"
                            >
                              <Link2 className="mr-1 size-3.5" />
                              接入信息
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

          {filtered.length > PAGE_SIZE ? (
            <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
              <span>
                共{' '}
                <strong className="text-foreground">{filtered.length}</strong>{' '}
                个项目 · 第 {safePage} / {totalPages} 页
              </span>
              <div className="flex gap-2">
                <Button
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  size="sm"
                  variant="outline"
                >
                  上一页
                </Button>
                <Button
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  size="sm"
                  variant="outline"
                >
                  下一页
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* 820px 居中 5 标签配置弹窗 */}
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

      {/* 独立「接入信息」抽屉 */}
      <Sheet
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setAccessRepo(null);
        }}
        open={accessRepo !== null}
      >
        <SheetContent className="max-w-[378px] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>接入信息 · {accessRepo?.name ?? ''}</SheetTitle>
            <SheetDescription>
              复制 Webhook URL 与 Secret Token 到 GitLab 项目 Webhooks 设置。
            </SheetDescription>
          </SheetHeader>

          {accessRepo ? (
            <div className="space-y-4 pt-3 text-xs">
              <div className="space-y-1.5 rounded-lg border border-border bg-secondary/20 p-3">
                <div className="font-medium text-foreground">Webhook URL</div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <code className="break-all font-mono text-[11px]">
                    {accessRepo.webhook_url ?? webhookCallbackUrl}
                  </code>
                  <CopyButton
                    label="复制 URL"
                    value={accessRepo.webhook_url ?? webhookCallbackUrl}
                  />
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-border p-3">
                <div className="font-medium text-foreground">Secret Token</div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    disabled={accessTokenLoading}
                    onClick={() => void revealAccessToken(accessRepo.id)}
                    size="sm"
                    variant="outline"
                  >
                    <KeyRound className="mr-1 size-3.5" />
                    {accessTokenLoading ? '读取中…' : '显示 Secret Token'}
                  </Button>
                  {session.canEdit ? (
                    <Button
                      disabled={rotateToken.isPending}
                      onClick={() =>
                        void handleRotateAccessToken(accessRepo.id)
                      }
                      size="sm"
                      variant="outline"
                    >
                      <RotateCw className="mr-1 size-3.5" />
                      轮换令牌
                    </Button>
                  ) : null}
                </div>
                {accessToken ? (
                  <div className="flex items-center gap-2 pt-1">
                    <code className="break-all rounded bg-secondary px-2 py-1 font-mono text-[11px]">
                      {accessToken}
                    </code>
                    <CopyButton label="复制令牌" value={accessToken} />
                  </div>
                ) : null}
                {accessNotice ? (
                  <p className="text-[11px] text-accent">{accessNotice}</p>
                ) : null}
              </div>

              <div className="space-y-1 rounded-lg border border-border p-3">
                <div className="text-muted">最近一次 Webhook 到达时间</div>
                <div className="font-medium text-foreground">
                  {String(
                    (accessRepo as Record<string, unknown>).last_webhook_at ??
                      readinessMap.get(accessRepo.id)?.last_webhook_at ??
                      '尚未收到 Webhook 事件',
                  )}
                </div>
              </div>

              <div className="flex gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link href={`/onboarding?repository=${accessRepo.id}`}>
                    前往接入清单核查
                  </Link>
                </Button>
                <Button
                  onClick={() => {
                    const id = accessRepo.id;
                    setAccessRepo(null);
                    openRepoConfig(id, 'diagnosis');
                  }}
                  size="sm"
                >
                  打开连接诊断
                </Button>
              </div>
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
        <DialogContent className="max-h-[88vh] max-w-[650px] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>新增 GitLab 项目</DialogTitle>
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
