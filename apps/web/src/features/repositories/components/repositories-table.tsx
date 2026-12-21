'use client';

import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronUp,
  ClipboardList,
  GitBranch,
  HelpCircle,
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
import {
  TableIconActions,
  TableIconButton,
  TableIconDivider,
} from '@/components/ui/icon-action';
import { Input } from '@/components/ui/input';
import { SegmentedNav } from '@/components/ui/segmented-nav';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  StackedTableCell,
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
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

  function clearFilters() {
    setKeywordDraft('');
    const next = new URLSearchParams(searchParams.toString());
    for (const key of [
      'repo_q',
      'repo_status',
      'repo_target',
      'repo_readiness',
      'repo_page',
    ]) {
      next.delete(key);
    }
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  const hasFilters = Boolean(
    keyword ||
      statusFilter !== 'all' ||
      readinessFilter !== 'all' ||
      feishuFilter !== 'all',
  );

  const feishuNameMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const target of feishuTargetsQuery.data ?? []) {
      const id = Number(target.id);
      if (id > 0 && typeof target.name === 'string') {
        map.set(id, target.name);
      }
    }
    return map;
  }, [feishuTargetsQuery.data]);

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
          <Button
            asChild
            className="h-10 rounded-md px-4 text-sm"
            size="default"
            variant="outline"
          >
            <Link href="/onboarding">
              <ClipboardList className="size-[15px]" />
              接入清单
            </Link>
          </Button>
          {session.canEdit ? (
            <Button
              className="h-10 rounded-md px-4 text-sm"
              onClick={() => setCreateOpen(true)}
              size="default"
            >
              <Plus className="size-4" />
              添加仓库
            </Button>
          ) : null}
        </div>
      </div>

      {/* 可折叠 GitLab Webhook 配置指引 */}
      <div className="rounded-[10px] border border-card-border bg-surface px-4 py-[11px] text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="shrink-0 font-medium text-foreground">
            GitLab 回调地址
          </span>
          <code
            className="max-w-[460px] truncate bg-transparent font-mono text-[12.5px] text-muted"
            title={webhookCallbackUrl}
          >
            {webhookCallbackUrl}
          </code>
          <CopyButton label="复制地址" value={webhookCallbackUrl} />
          <Button
            aria-expanded={guideOpen}
            className="ml-auto h-auto px-1 py-0 text-xs"
            onClick={() => setGuideOpen((prev) => !prev)}
            size="sm"
            type="button"
            variant="link"
          >
            <span>{guideOpen ? '收起指引' : '配置指引'}</span>
            {guideOpen ? (
              <ChevronUp className="size-3.5" />
            ) : (
              <ChevronDown className="size-3.5" />
            )}
          </Button>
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
          className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {actionError}
        </div>
      ) : null}

      <Card className="rounded-xl border-card-border p-3 md:p-[18px]">
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedNav
              ariaLabel="仓库接收状态筛选"
              items={[
                { value: 'all', label: '全部', count: items.length },
                { value: 'enabled', label: '接收已启用', count: enabledCount },
                {
                  value: 'disabled',
                  label: '接收已暂停',
                  count: disabledCount,
                },
              ]}
              onChange={(val) => updateListParam('repo_status', val)}
              value={statusFilter}
            />

            <form
              className="grid w-full grid-cols-1 items-center gap-2 md:flex md:w-auto"
              onSubmit={(event) => {
                event.preventDefault();
                updateListParam('repo_q', keywordDraft.trim());
              }}
            >
              <Input
                aria-label="搜索仓库"
                className="h-9 w-full rounded-[7px] border-input bg-surface text-[13px] md:w-[268px]"
                onChange={(event) => {
                  setKeywordDraft(event.target.value);
                  updateListParam('repo_q', event.target.value.trim());
                }}
                placeholder="仓库名称或项目 ID"
                value={keywordDraft}
              />
              <select
                aria-label="接入状态筛选"
                className="h-9 w-full rounded-[7px] border border-input bg-surface px-2.5 text-[13px] md:w-auto"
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
                className="col-span-2 h-9 w-full rounded-[7px] border border-input bg-surface px-2.5 text-[13px] md:w-auto"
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
            <div className="space-y-2 py-12 text-center text-sm text-muted">
              <p>{hasFilters ? '没有符合条件的仓库' : '暂无已接入项目。'}</p>
              {hasFilters ? (
                <Button onClick={clearFilters} size="sm" variant="link">
                  清空筛选
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table className="block md:table md:min-w-[865px] md:table-fixed">
                <TableHeader className="hidden md:table-header-group">
                  <TableRow>
                    <TableHead className="w-[15%]">仓库</TableHead>
                    <TableHead className="w-[15%]">分支</TableHead>
                    <TableHead className="w-[13%]">连接验证</TableHead>
                    <TableHead className="w-[16%]">评审触发</TableHead>
                    <TableHead className="w-[14%]">飞书通道</TableHead>
                    <TableHead className="w-[14%]">
                      <span
                        className="inline-flex items-center gap-1"
                        title="关闭后将暂停接收该仓库的全部 MR 与 Push Webhook 事件"
                      >
                        <span>Webhook 接收</span>
                        <HelpCircle
                          aria-hidden="true"
                          className="size-3.5 text-subtle"
                        />
                      </span>
                    </TableHead>
                    <TableHead className="w-[132px] text-left">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="block md:table-row-group">
                  {pageItems.map((repo) => {
                    const ready = readinessMap.get(repo.id);
                    const readyKey = readinessStatus(ready?.status);
                    const isEnabled = repo.enabled !== false;
                    const branches =
                      Array.isArray(repo.target_branches) &&
                      repo.target_branches.length > 0
                        ? repo.target_branches
                        : [repo.target_branch ?? repo.default_branch ?? 'main'];
                    const branchesText = branches.join('、');
                    const targetIdRaw =
                      repo.feishu_target_id ?? repo.notification_target_id;
                    const targetId =
                      typeof targetIdRaw === 'number' ? targetIdRaw : null;
                    const feishuLabel =
                      repo.notification_target_name ??
                      ((repo as Record<string, unknown>).feishu_target_name as
                        | string
                        | undefined) ??
                      (targetId != null
                        ? feishuTargetsQuery.isError
                          ? '飞书配置待确认'
                          : (feishuNameMap.get(targetId) ??
                            '关联通道不存在，请核对')
                        : null);
                    const readinessText =
                      readyKey === 'ready'
                        ? '已验证'
                        : readyKey === 'needs_check'
                          ? '待重新测试'
                          : readyKey === 'paused'
                            ? '已暂停'
                            : readinessQuery.isError
                              ? '接入状态待确认'
                              : '接入状态未知';

                    return (
                      <TableRow
                        className="block py-2 md:table-row md:py-0"
                        key={repo.id}
                      >
                        <StackedTableCell label="仓库">
                          <strong
                            className="block truncate text-[13.5px] font-semibold text-foreground"
                            title={repo.name}
                          >
                            {repo.name}
                          </strong>
                        </StackedTableCell>
                        <StackedTableCell label="分支">
                          <span
                            className="inline-flex max-w-full items-center gap-[5px] rounded-[5px] border border-[#e8eaed] bg-[#f5f6f8] px-2 py-0.5 font-mono text-[12.5px] text-[#374151]"
                            title={branchesText}
                          >
                            <GitBranch
                              aria-hidden="true"
                              className="size-3 shrink-0 text-subtle"
                            />
                            <span className="truncate">{branchesText}</span>
                          </span>
                        </StackedTableCell>
                        <StackedTableCell label="连接验证">
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1.5 text-[13px]">
                              <span
                                aria-hidden="true"
                                className={cn(
                                  'size-1.5 shrink-0 rounded-full',
                                  readyKey === 'ready'
                                    ? 'bg-[#22c55e]'
                                    : readyKey === 'needs_check'
                                      ? 'bg-[#d97706]'
                                      : 'bg-[#9ca3af]',
                                )}
                              />
                              <span
                                className={cn(
                                  readyKey === 'ready'
                                    ? 'text-[#247357]'
                                    : readyKey === 'needs_check'
                                      ? 'font-medium text-[#b45309]'
                                      : 'text-subtle',
                                )}
                              >
                                {readinessText}
                              </span>
                            </span>
                            {readyKey === 'needs_check' ? (
                              <div>
                                <button
                                  className="text-[12.5px] text-accent hover:underline"
                                  onClick={() =>
                                    openRepoConfig(repo.id, 'diagnosis')
                                  }
                                  type="button"
                                >
                                  接入诊断 →
                                </button>
                              </div>
                            ) : null}
                          </div>
                        </StackedTableCell>
                        <StackedTableCell label="评审触发">
                          {repo.premerge_enabled ||
                          repo.enable_default_branch_pushes ? (
                            <div className="flex flex-wrap gap-1">
                              {repo.premerge_enabled ? (
                                <Badge variant="default">合并前 MR</Badge>
                              ) : null}
                              {repo.enable_default_branch_pushes ? (
                                <Badge variant="secondary">Push</Badge>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-[13px] text-subtle">
                              未启用
                            </span>
                          )}
                        </StackedTableCell>
                        <StackedTableCell label="飞书通道">
                          {feishuLabel ? (
                            <span
                              className="block truncate text-[13px] text-foreground"
                              title={feishuLabel}
                            >
                              {feishuLabel}
                            </span>
                          ) : (
                            <span className="text-[13px] text-subtle">
                              未配置
                            </span>
                          )}
                        </StackedTableCell>
                        <StackedTableCell label="Webhook 接收">
                          <div className="inline-flex items-center gap-2 whitespace-nowrap text-[13px]">
                            <Switch
                              aria-label={`${repo.name} 接收 webhook`}
                              checked={isEnabled}
                              disabled={
                                !session.canEdit || updateRepo.isPending
                              }
                              onCheckedChange={() =>
                                void handleToggleEnabled(repo)
                              }
                              size="sm"
                            />
                            <span
                              className={
                                isEnabled ? 'text-foreground' : 'text-subtle'
                              }
                            >
                              {isEnabled ? '已启用' : '已暂停'}
                            </span>
                          </div>
                        </StackedTableCell>
                        <StackedTableCell className="md:text-left" label="操作">
                          <TableIconActions>
                            <TableIconButton
                              hint="编辑仓库"
                              icon={<Pencil className="size-[15px]" />}
                              label={`编辑 ${repo.name}`}
                              onClick={() =>
                                openRepoConfig(repo.id, 'connection')
                              }
                            />
                            <TableIconButton
                              hint="接入信息"
                              icon={<Info className="size-[15px]" />}
                              label={`查看 ${repo.name} 接入信息`}
                              onClick={() => setAccessRepo(repo)}
                            />
                            {session.canEdit ? (
                              <>
                                <TableIconDivider />
                                <TableIconButton
                                  hint="删除仓库"
                                  icon={<Trash2 className="size-[15px]" />}
                                  label={`删除 ${repo.name}`}
                                  onClick={() => setDeleteTarget(repo)}
                                  tone="danger"
                                />
                              </>
                            ) : null}
                          </TableIconActions>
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
