'use client';

import { useQuery } from '@tanstack/react-query';
import {
  ExternalLink,
  Upload,
  Paperclip,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import Image from 'next/image';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { cn } from '@/lib/utils';
import { ListPagination } from '@/components/shared/list-pagination';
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
import type { FeedbackFilterKey } from '../api/keys';
import {
  useCreateFeedbackIssue,
  useUploadFeedbackAttachment,
} from '../api/mutations';
import { feedbackListQuery, feedbackTargetsQuery } from '../api/queries';
import {
  createFeedbackFormSchema,
  FEEDBACK_KINDS,
  FEEDBACK_MODULES,
  FEEDBACK_PRIORITIES,
} from '../schema';
import { FeedbackDetailSheet } from './feedback-detail-sheet';

const STATUS_TABS = [
  { value: '', label: '全部' },
  { value: 'pending_review', label: '待审核' },
  { value: 'analyzing', label: '分析中' },
  { value: 'developing', label: '开发中' },
  { value: 'verifying', label: '待验证' },
  { value: 'resolved', label: '已上线' },
  { value: 'rejected', label: '已驳回' },
] as const;

const STATUS_RANK: Record<string, number> = {
  pending_review: 1,
  analyzing: 2,
  developing: 3,
  verifying: 4,
  resolved: 5,
  rejected: 1,
};

const KIND_LABELS: Record<string, string> = {
  bug: '缺陷',
  optimization: '体验优化',
  feature: '新需求',
};

const PRIORITY_LABELS = {
  P0: 'P0 紧急',
  P1: 'P1 高',
  P2: 'P2 中',
  P3: 'P3 低',
} as const;

const MAX_ATTACHMENTS = 5;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

interface UploadedDraft {
  id: number;
  name: string;
  previewUrl: string;
}

function parseFilter(params: URLSearchParams): FeedbackFilterKey {
  const target = params.get('target');
  const repository = target?.match(/^repo:([1-9]\d*)$/)?.[1];
  return {
    status: params.get('status') ?? '',
    priority: params.get('priority') ?? '',
    kind: params.get('kind') ?? '',
    module: params.get('module') ?? '',
    targetScope: repository
      ? 'repository'
      : target === 'platform' || target === 'repository'
        ? target
        : (params.get('target_scope') ?? ''),
    repositoryId:
      repository ?? (target ? '' : (params.get('repository_id') ?? '')),
    q: params.get('q') ?? '',
    mine: params.get('mine') === '1' || params.get('mine') === 'true',
    page: Math.max(1, Number(params.get('page')) || 1),
    pageSize: Math.min(
      100,
      Math.max(10, Number(params.get('page_size')) || 20),
    ),
  };
}

function statusBadgeVariant(status: string) {
  if (status === 'resolved') return 'success' as const;
  if (status === 'rejected') return 'destructive' as const;
  if (status === 'pending_review') return 'warning' as const;
  return 'secondary' as const;
}

function priorityBadgeVariant(priority: string | null | undefined) {
  if (priority === 'P0') return 'destructive' as const;
  if (priority === 'P1') return 'warning' as const;
  return 'secondary' as const;
}

function MiniProgress({
  status,
  summary,
}: {
  status: string;
  summary?: string | null;
}) {
  const rank = STATUS_RANK[status] ?? 1;
  const label = STATUS_TABS.find((t) => t.value === status)?.label ?? status;

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Badge variant={statusBadgeVariant(status)}>{label}</Badge>
        <div aria-hidden="true" className="flex w-20 gap-0.5">
          {[1, 2, 3, 4, 5].map((index) => {
            let colorClass = 'bg-border';
            if (status === 'rejected') {
              colorClass =
                index === 1
                  ? 'bg-accent'
                  : index === 2
                    ? 'bg-danger'
                    : 'bg-border';
            } else if (status === 'resolved') {
              colorClass = 'bg-success';
            } else if (index < rank) {
              colorClass = 'bg-accent';
            } else if (index === rank) {
              colorClass =
                status === 'analyzing'
                  ? 'bg-purple-500'
                  : status === 'verifying'
                    ? 'bg-cyan-500'
                    : 'bg-accent';
            }
            return (
              <span
                className={`h-1.5 flex-1 rounded-full ${colorClass}`}
                key={index}
              />
            );
          })}
        </div>
      </div>
      {summary ? (
        <div
          className="max-w-[240px] truncate text-[11px] text-muted"
          title={summary}
        >
          {summary}
        </div>
      ) : null}
    </div>
  );
}

/** 优化反馈工作台：1:1 对齐 8781 高密度四列表格、?issue= URL 同步、自适应轮询、拖拽粘贴截图与生命周期抽屉。 */
export function FeedbackWorkbench() {
  const session = useWorkspaceSession();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const filter = useMemo(() => parseFilter(searchParams), [searchParams]);
  const detailIssueId = useMemo(() => {
    const raw = Number(searchParams.get('issue'));
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }, [searchParams]);

  const [keywordDraft, setKeywordDraft] = useState(filter.q);
  useEffect(() => setKeywordDraft(filter.q), [filter.q]);
  const [createOpen, setCreateOpen] = useState(false);

  // 提交表单状态
  const [targetValue, setTargetValue] = useState<string>('platform');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] =
    useState<(typeof FEEDBACK_KINDS)[number]>('optimization');
  const [moduleName, setModuleName] =
    useState<(typeof FEEDBACK_MODULES)[number]>('评审任务');
  const [priority, setPriority] =
    useState<(typeof FEEDBACK_PRIORITIES)[number]>('P2');
  const [attachments, setAttachments] = useState<UploadedDraft[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 关闭弹窗时释放本地缩略图 ObjectURL
  useEffect(() => {
    if (createOpen) return;
    setAttachments((prev) => {
      for (const item of prev) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      return [];
    });
  }, [createOpen]);

  const listQuery = useQuery({
    ...feedbackListQuery(filter),
    refetchInterval: (query) => {
      const list = query.state.data?.items ?? [];
      const hasRunning = list.some((item) => {
        const latestRun = (item as Record<string, unknown>).latest_run as
          | Record<string, unknown>
          | undefined;
        const st = String(latestRun?.status ?? '');
        return st === 'queued' || st === 'running';
      });
      return hasRunning ? 5_000 : 20_000;
    },
  });
  const targetsQuery = useQuery(feedbackTargetsQuery());
  const createMutation = useCreateFeedbackIssue();
  const uploadMutation = useUploadFeedbackAttachment();

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const hasFilters = Boolean(
    filter.status ||
      filter.priority ||
      filter.kind ||
      filter.module ||
      filter.targetScope ||
      filter.repositoryId ||
      filter.q ||
      filter.mine,
  );
  const counts = listQuery.data?.status_counts ?? listQuery.data?.counts ?? {};
  const repositories = targetsQuery.data?.repositories ?? [];

  function updateUrl(mutator: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(searchParams.toString());
    mutator(next);
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function selectIssue(id: number | null) {
    updateUrl((next) => {
      if (id === null) next.delete('issue');
      else next.set('issue', String(id));
    });
  }

  async function uploadImageFiles(files: File[]) {
    setFormError(null);
    let currentCount = attachments.length;
    for (const file of files) {
      if (currentCount >= MAX_ATTACHMENTS) {
        setFormError(`最多上传 ${MAX_ATTACHMENTS} 张截图`);
        break;
      }
      if (!file.type.startsWith('image/')) {
        setFormError('仅支持上传图片格式截图');
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        setFormError('单张截图大小不能超过 5 MB');
        continue;
      }
      try {
        const res = await uploadMutation.mutateAsync(file);
        const previewUrl =
          typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(file)
            : '';
        setAttachments((prev) => [
          ...prev,
          { id: res.id, name: res.filename ?? file.name, previewUrl },
        ]);
        currentCount += 1;
      } catch (err) {
        setFormError(err instanceof Error ? err.message : '截图上传失败');
      }
    }
  }

  function removeAttachment(id: number) {
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }

  function handlePaste(event: React.ClipboardEvent) {
    const itemsList = event.clipboardData?.items;
    if (!itemsList) return;
    const pastedImages: File[] = [];
    for (const item of Array.from(itemsList)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) pastedImages.push(file);
      }
    }
    if (pastedImages.length > 0) {
      event.preventDefault();
      void uploadImageFiles(pastedImages);
    }
  }

  async function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFormError(null);
    const parsed = createFeedbackFormSchema.safeParse({
      title,
      description,
      kind,
      module: moduleName,
      priority,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? '请完善反馈内容');
      return;
    }
    const isRepo = targetValue.startsWith('repo:');
    const repositoryId = isRepo ? Number(targetValue.slice(5)) : null;
    try {
      const created = await createMutation.mutateAsync({
        ...parsed.data,
        target_scope: isRepo ? 'repository' : 'platform',
        repository_id: repositoryId,
        attachment_ids: attachments.map((item) => item.id),
      });
      setTitle('');
      setDescription('');
      setTargetValue('platform');
      setCreateOpen(false);
      const createdId = Number((created as Record<string, unknown>)?.id ?? 0);
      setSubmitNotice(
        createdId > 0
          ? `已提交反馈 #${createdId}，感谢共建！`
          : '反馈已提交，感谢共建！',
      );
      if (createdId > 0) {
        selectIssue(createdId);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '提交反馈失败');
    }
  }

  const currentTargetFilter =
    filter.targetScope === 'platform'
      ? 'platform'
      : filter.repositoryId
        ? `repo:${filter.repositoryId}`
        : filter.targetScope === 'repository'
          ? 'repository'
          : '';

  function openCreate() {
    setFormError(null);
    setCreateOpen(true);
  }

  return (
    <div className="space-y-4">
      <div className="flex min-h-[70px] flex-wrap items-start justify-between gap-2 border-b border-border pb-5">
        <h1 className="text-2xl font-bold tracking-tight">优化反馈</h1>
        <div className="flex items-center gap-2">
          <Button
            className="h-10 bg-surface"
            disabled={listQuery.isFetching}
            onClick={() => void listQuery.refetch()}
            variant="outline"
          >
            <RefreshCw
              className={cn('size-4', listQuery.isFetching && 'animate-spin')}
            />
            刷新
          </Button>
          <Button className="h-10" onClick={openCreate}>
            <Plus className="size-4" />
            提交反馈
          </Button>
        </div>
      </div>

      {submitNotice ? (
        <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
          {submitNotice}
        </div>
      ) : null}

      <Card className="rounded-lg p-4">
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-secondary/60 p-1">
            {STATUS_TABS.map((tab) => {
              const count = tab.value
                ? counts[tab.value]
                : (counts.total ?? counts.all);
              return (
                <Button
                  aria-pressed={filter.status === tab.value}
                  key={tab.value || 'all'}
                  onClick={() =>
                    updateUrl((next) => {
                      next.delete('page');
                      if (tab.value) next.set('status', tab.value);
                      else next.delete('status');
                    })
                  }
                  className="h-10 px-4"
                  variant={filter.status === tab.value ? 'default' : 'ghost'}
                >
                  {tab.label}
                  <span className="ml-1.5 text-xs font-normal opacity-80">
                    {count ?? '—'}
                  </span>
                </Button>
              );
            })}
          </div>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              updateUrl((next) => {
                next.delete('page');
                if (keywordDraft.trim()) next.set('q', keywordDraft.trim());
                else next.delete('q');
              });
            }}
          >
            {repositories.length > 0 || currentTargetFilter ? (
              <select
                aria-label="目标项目筛选"
                className="h-10 min-w-35 rounded-md border border-input bg-surface px-2.5 text-sm"
                onChange={(e) => {
                  const v = e.target.value;
                  updateUrl((next) => {
                    next.delete('page');
                    next.delete('target_scope');
                    next.delete('repository_id');
                    if (v) next.set('target', v);
                    else next.delete('target');
                  });
                }}
                value={currentTargetFilter}
              >
                <option value="">全部范围</option>
                <option value="platform">平台本身</option>
                <option value="repository">全部业务项目</option>
                {filter.repositoryId &&
                !repositories.some(
                  ({ id }) => String(id) === filter.repositoryId,
                ) ? (
                  <option value={`repo:${filter.repositoryId}`}>
                    项目 #{filter.repositoryId}
                  </option>
                ) : null}
                {repositories.map((repo) => (
                  <option key={repo.id} value={`repo:${repo.id}`}>
                    业务项目 · {repo.name}
                  </option>
                ))}
              </select>
            ) : null}

            <select
              aria-label="优先级筛选"
              className="h-10 min-w-35 rounded-md border border-input bg-surface px-2.5 text-sm"
              onChange={(e) =>
                updateUrl((next) => {
                  next.delete('page');
                  if (e.target.value) next.set('priority', e.target.value);
                  else next.delete('priority');
                })
              }
              value={filter.priority}
            >
              <option value="">优先级</option>
              {FEEDBACK_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <select
              aria-label="类型筛选"
              className="h-10 min-w-35 rounded-md border border-input bg-surface px-2.5 text-sm"
              onChange={(e) =>
                updateUrl((next) => {
                  next.delete('page');
                  if (e.target.value) next.set('kind', e.target.value);
                  else next.delete('kind');
                })
              }
              value={filter.kind}
            >
              <option value="">类型</option>
              {FEEDBACK_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k] ?? k}
                </option>
              ))}
            </select>

            <select
              aria-label="模块筛选"
              className="h-10 min-w-35 rounded-md border border-input bg-surface px-2.5 text-sm"
              onChange={(e) =>
                updateUrl((next) => {
                  next.delete('page');
                  if (e.target.value) next.set('module', e.target.value);
                  else next.delete('module');
                })
              }
              value={filter.module}
            >
              <option value="">模块</option>
              {FEEDBACK_MODULES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <Input
              aria-label="搜索反馈"
              className="h-10 w-65 max-w-full rounded-md border-input bg-surface text-sm"
              onChange={(e) => setKeywordDraft(e.target.value)}
              placeholder="搜索标题、描述或编号…"
              value={keywordDraft}
            />

            <Button className="h-10" type="submit" variant="outline">
              搜索
            </Button>
            <label className="flex items-center gap-2 text-sm">
              <input
                checked={filter.mine}
                className="size-5 accent-primary"
                onChange={(e) =>
                  updateUrl((next) => {
                    next.delete('page');
                    if (e.target.checked) next.set('mine', '1');
                    else next.delete('mine');
                  })
                }
                type="checkbox"
              />
              仅看我提交的
            </label>
          </form>

          {listQuery.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : listQuery.isError ? (
            <div className="py-8 text-center text-sm text-danger" role="alert">
              读取优化反馈列表失败。
            </div>
          ) : items.length === 0 ? (
            <div className="space-y-2 px-4 py-8 text-center sm:py-8">
              <h2 className="font-semibold">
                {hasFilters ? '暂无符合条件的优化反馈' : '暂无优化反馈'}
              </h2>
              {hasFilters ? null : (
                <>
                  <p className="text-muted">
                    提交评审体验或项目协作中的问题，可在这里跟进处理进度。
                  </p>
                  <Button className="mt-1 h-10" onClick={openCreate}>
                    提交第一条反馈
                  </Button>
                </>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>议题与联动</TableHead>
                    <TableHead className="w-[240px]">进度</TableHead>
                    <TableHead className="w-[150px]">提交人</TableHead>
                    <TableHead className="w-[110px] text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => {
                    const rec = item as Record<string, unknown>;
                    const targetScope = String(rec.target_scope ?? 'platform');
                    const repoName = String(rec.repository_name ?? '');
                    const attachmentCount = Number(rec.attachment_count ?? 0);
                    const gitlabIssueIid = rec.gitlab_issue_iid
                      ? String(rec.gitlab_issue_iid)
                      : '';
                    const gitlabIssueUrl = String(rec.gitlab_issue_url ?? '');
                    const gitlabBranchName = String(
                      rec.gitlab_branch_name ?? '',
                    );
                    const gitlabBranchUrl = String(rec.gitlab_branch_url ?? '');
                    const gitlabMrIid = rec.gitlab_mr_iid
                      ? String(rec.gitlab_mr_iid)
                      : '';
                    const gitlabMrUrl = String(rec.gitlab_mr_url ?? '');
                    const progressSummary =
                      typeof rec.progress_summary === 'string'
                        ? rec.progress_summary
                        : null;
                    const reporterName = String(
                      rec.reporter_name ?? rec.author ?? '-',
                    );
                    const isPendingReview = item.status === 'pending_review';

                    return (
                      <TableRow
                        className="cursor-pointer hover:bg-secondary/30"
                        key={item.id}
                        onClick={() => selectIssue(item.id)}
                      >
                        <TableCell>
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-xs text-muted">
                                #{item.id}
                              </span>
                              {(repositories.length > 0 ||
                                targetScope === 'repository') && (
                                <Badge variant="outline">
                                  {targetScope === 'repository' && repoName
                                    ? repoName
                                    : '平台本身'}
                                </Badge>
                              )}
                              {item.priority ? (
                                <Badge
                                  variant={priorityBadgeVariant(item.priority)}
                                >
                                  {item.priority}
                                </Badge>
                              ) : null}
                              <Badge variant="outline">
                                {KIND_LABELS[item.kind ?? ''] ??
                                  item.kind ??
                                  '优化'}
                              </Badge>
                              <span className="font-medium text-foreground">
                                {item.title}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                              <span>{item.module ?? '其他'}</span>
                              {attachmentCount > 0 ? (
                                <span className="inline-flex items-center gap-0.5">
                                  <Paperclip className="size-3" />
                                  {attachmentCount} 图
                                </span>
                              ) : null}
                              {gitlabIssueIid && gitlabIssueUrl ? (
                                <a
                                  className="inline-flex items-center gap-0.5 rounded bg-secondary/70 px-1.5 py-0.5 text-accent hover:underline"
                                  href={gitlabIssueUrl}
                                  onClick={(e) => e.stopPropagation()}
                                  rel="noreferrer"
                                  target="_blank"
                                >
                                  GitLab #{gitlabIssueIid}
                                  <ExternalLink className="size-2.5" />
                                </a>
                              ) : null}
                              {gitlabBranchName ? (
                                gitlabBranchUrl ? (
                                  <a
                                    className="inline-flex items-center gap-0.5 rounded bg-secondary/70 px-1.5 py-0.5 font-mono text-accent hover:underline"
                                    href={gitlabBranchUrl}
                                    onClick={(e) => e.stopPropagation()}
                                    rel="noreferrer"
                                    target="_blank"
                                  >
                                    {gitlabBranchName}
                                    <ExternalLink className="size-2.5" />
                                  </a>
                                ) : (
                                  <span className="rounded bg-secondary/70 px-1.5 py-0.5 font-mono">
                                    本地分支 {gitlabBranchName}
                                  </span>
                                )
                              ) : null}
                              {gitlabMrIid && gitlabMrUrl ? (
                                <a
                                  className="inline-flex items-center gap-0.5 rounded bg-secondary/70 px-1.5 py-0.5 text-accent hover:underline"
                                  href={gitlabMrUrl}
                                  onClick={(e) => e.stopPropagation()}
                                  rel="noreferrer"
                                  target="_blank"
                                >
                                  MR !{gitlabMrIid}
                                  <ExternalLink className="size-2.5" />
                                </a>
                              ) : null}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <MiniProgress
                            status={item.status}
                            summary={progressSummary}
                          />
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="font-medium text-foreground">
                            {reporterName}
                          </div>
                          <div className="text-[11px] text-muted">
                            {item.created_at ?? '-'}
                          </div>
                        </TableCell>
                        <TableCell
                          className="text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {session.canEdit && isPendingReview ? (
                            <Button
                              onClick={() => selectIssue(item.id)}
                              size="sm"
                            >
                              去审核
                            </Button>
                          ) : (
                            <Button
                              onClick={() => selectIssue(item.id)}
                              size="sm"
                              variant="ghost"
                            >
                              查看详情
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          {total > 0 ? (
            <ListPagination
              disabled={listQuery.isPending || listQuery.isError}
              label="优化反馈分页"
              onPage={(page) =>
                updateUrl((next) => next.set('page', String(page)))
              }
              onPageSize={(size) =>
                updateUrl((next) => {
                  next.set('page_size', String(size));
                  next.delete('page');
                })
              }
              page={filter.page}
              pageSize={filter.pageSize}
              total={total}
            />
          ) : null}
        </CardContent>
      </Card>

      <FeedbackDetailSheet
        issueId={detailIssueId}
        onOpenChange={(open) => {
          if (!open) selectIssue(null);
        }}
      />

      {/* 提交优化反馈弹窗（560px，支持拖拽/选择/Ctrl+V 粘贴截图与缩略图预览） */}
      <Dialog onOpenChange={setCreateOpen} open={createOpen}>
        <DialogContent
          className="top-[min(108px,13dvh)] max-h-[calc(100dvh-124px)] w-[calc(100%-1rem)] max-w-[560px] translate-y-0 gap-2 rounded-lg py-5 sm:top-[min(100px,10dvh)] sm:max-h-[85dvh]"
          onPaste={handlePaste}
        >
          <DialogHeader>
            <DialogTitle>提交优化反馈</DialogTitle>
            <DialogDescription className="sr-only">
              填写反馈内容，可附上截图。
            </DialogDescription>
          </DialogHeader>

          <form className="space-y-3" onSubmit={handleCreateSubmit}>
            {repositories.length > 0 ? (
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="fb-target">
                  目标项目
                </label>
                <select
                  className="h-10 w-full rounded-md border border-input bg-surface px-2.5 text-sm"
                  id="fb-target"
                  onChange={(e) => setTargetValue(e.target.value)}
                  value={targetValue}
                >
                  <option value="platform">
                    Code Review 平台本身（本机仓库）
                  </option>
                  {repositories.map((repo) => (
                    <option key={repo.id} value={`repo:${repo.id}`}>
                      业务项目 · {repo.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="fb-priority">
                  优先级
                </label>
                <select
                  className="h-10 w-full rounded-md border border-input bg-surface px-2.5 text-sm"
                  id="fb-priority"
                  onChange={(e) =>
                    setPriority(
                      e.target.value as (typeof FEEDBACK_PRIORITIES)[number],
                    )
                  }
                  value={priority}
                >
                  {FEEDBACK_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="fb-kind">
                  类型
                </label>
                <select
                  className="h-10 w-full rounded-md border border-input bg-surface px-2.5 text-sm"
                  id="fb-kind"
                  onChange={(e) =>
                    setKind(e.target.value as (typeof FEEDBACK_KINDS)[number])
                  }
                  value={kind}
                >
                  {FEEDBACK_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABELS[k] ?? k}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="fb-module">
                  所属模块
                </label>
                <select
                  className="h-10 w-full rounded-md border border-input bg-surface px-2.5 text-sm"
                  id="fb-module"
                  onChange={(e) =>
                    setModuleName(
                      e.target.value as (typeof FEEDBACK_MODULES)[number],
                    )
                  }
                  value={moduleName}
                >
                  {FEEDBACK_MODULES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium" htmlFor="fb-title">
                标题
              </label>
              <Input
                className="h-10 rounded-md border-input bg-surface"
                id="fb-title"
                onChange={(e) => setTitle(e.target.value)}
                placeholder="简明概括遇到的问题或希望优化的点"
                value={title}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium" htmlFor="fb-desc">
                详细描述
              </label>
              <textarea
                className="min-h-[106px] w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
                id="fb-desc"
                onChange={(e) => setDescription(e.target.value)}
                placeholder="补充复现步骤、当前现象与期望效果"
                value={description}
              />
            </div>

            <div className="space-y-2">
              <div className="font-medium text-xs">
                截图附件（最多 {MAX_ATTACHMENTS} 张，支持选择或直接粘贴）
              </div>

              <button
                className={`flex w-full flex-col items-center justify-center min-h-24 gap-1 rounded-lg border border-dashed px-4 py-3 text-sm transition-colors ${
                  dragOver
                    ? 'border-accent bg-accent/5 text-accent'
                    : 'border-input bg-secondary/50 hover:border-accent/60'
                }`}
                disabled={
                  uploadMutation.isPending ||
                  attachments.length >= MAX_ATTACHMENTS
                }
                onClick={() => fileInputRef.current?.click()}
                onDragLeave={() => setDragOver(false)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const files = Array.from(e.dataTransfer.files ?? []);
                  if (files.length > 0) void uploadImageFiles(files);
                }}
                type="button"
              >
                <Upload className="size-4" />
                <span>
                  {uploadMutation.isPending
                    ? '正在上传截图…'
                    : '点击选择图片，或直接 Ctrl/Cmd + V 粘贴截图'}
                </span>
                <span className="text-xs text-muted">
                  PNG / JPG / WebP / GIF，单张 ≤ 5MB
                </span>
              </button>
              <input
                accept="image/*"
                className="sr-only"
                multiple
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  if (files.length > 0) void uploadImageFiles(files);
                  e.target.value = '';
                }}
                ref={fileInputRef}
                type="file"
              />

              {attachments.length > 0 ? (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {attachments.map((att) => (
                    <div
                      className="group relative overflow-hidden rounded-lg border border-border bg-surface"
                      key={att.id}
                    >
                      {att.previewUrl ? (
                        <Image
                          alt={att.name}
                          className="h-16 w-full object-cover"
                          height={64}
                          src={att.previewUrl}
                          unoptimized
                          width={96}
                        />
                      ) : (
                        <div className="flex h-16 items-center justify-center bg-secondary/30 px-1 text-center text-[10px] text-muted">
                          {att.name}
                        </div>
                      )}
                      <button
                        aria-label={`移除附件 ${att.name}`}
                        className="absolute right-1 top-1 rounded-full bg-black/60 p-0.5 text-white hover:bg-black"
                        onClick={() => removeAttachment(att.id)}
                        type="button"
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            {formError ? (
              <p className="text-xs text-danger" role="alert">
                {formError}
              </p>
            ) : null}

            <DialogFooter className="pt-0">
              <Button
                onClick={() => setCreateOpen(false)}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button
                disabled={createMutation.isPending || uploadMutation.isPending}
                type="submit"
              >
                {createMutation.isPending ? '提交中…' : '提交反馈'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
