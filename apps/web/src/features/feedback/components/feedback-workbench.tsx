'use client';

import { useQuery } from '@tanstack/react-query';
import {
  ClipboardCheck,
  ExternalLink,
  Eye,
  Paperclip,
  Plus,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import Image from 'next/image';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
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
import { TableIconActions, TableIconButton } from '@/components/ui/icon-action';
import { Input } from '@/components/ui/input';
import { SegmentedNav } from '@/components/ui/segmented-nav';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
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
  bug: '功能缺陷',
  optimization: '体验优化',
  feature: '新需求',
};

const PRIORITY_LABELS = {
  P0: 'P0 紧急',
  P1: 'P1 高',
  P2: 'P2 中',
  P3: 'P3 低',
} as const;

function formatFeedbackTime(raw?: string | null): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString('zh-CN', {
    ...(sameYear ? {} : { year: 'numeric' }),
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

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
  if (priority === 'P2') return 'default' as const;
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
    <div className="min-w-0 space-y-1">
      <div>
        <Badge variant={statusBadgeVariant(status)}>{label}</Badge>
      </div>
      <div aria-hidden="true" className="flex max-w-[140px] gap-0.5">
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
      {summary ? (
        <div className="truncate text-[11.5px] text-subtle" title={summary}>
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
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const draftSessionRef = useRef(0);
  const attachmentsRef = useRef<UploadedDraft[]>([]);
  attachmentsRef.current = attachments;

  const resetCreateDraft = useCallback(() => {
    draftSessionRef.current += 1;
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    setUploading(false);
    setTitle('');
    setDescription('');
    setTargetValue('platform');
    setKind('optimization');
    setModuleName('评审任务');
    setPriority('P2');
    setFormError(null);
    setDragOver(false);
    setAttachments((prev) => {
      for (const item of prev) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      return [];
    });
  }, []);

  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
      for (const item of attachmentsRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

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

  const uploadImageFiles = useCallback(
    async (files: File[]) => {
      setFormError(null);
      const sessionId = draftSessionRef.current;
      const controller = new AbortController();
      uploadAbortRef.current?.abort();
      uploadAbortRef.current = controller;
      setUploading(true);
      let currentCount = attachmentsRef.current.length;
      try {
        for (const file of files) {
          if (
            controller.signal.aborted ||
            draftSessionRef.current !== sessionId
          ) {
            break;
          }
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
            const res = await uploadMutation.mutateAsync({
              file,
              signal: controller.signal,
            });
            if (
              controller.signal.aborted ||
              draftSessionRef.current !== sessionId
            ) {
              break;
            }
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
            if (
              controller.signal.aborted ||
              draftSessionRef.current !== sessionId
            ) {
              break;
            }
            setFormError(err instanceof Error ? err.message : '截图上传失败');
          }
        }
      } finally {
        if (uploadAbortRef.current === controller) {
          uploadAbortRef.current = null;
          setUploading(false);
        }
      }
    },
    [uploadMutation],
  );

  useEffect(() => {
    if (!createOpen) return;
    const onWindowPaste = (event: ClipboardEvent) => {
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
    };
    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, [createOpen, uploadImageFiles]);

  function removeAttachment(id: number) {
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }

  function requestCloseCreate() {
    if (createMutation.isPending) return;
    const hasDraft = Boolean(
      title.trim() || description.trim() || attachments.length > 0 || uploading,
    );
    if (
      hasDraft &&
      typeof window !== 'undefined' &&
      !window.confirm('当前反馈草稿尚未提交，确定放弃并关闭吗？')
    ) {
      return;
    }
    resetCreateDraft();
    setCreateOpen(false);
  }

  async function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (uploading || createMutation.isPending) return;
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
      resetCreateDraft();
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
        : '';

  function openCreate() {
    resetCreateDraft();
    setCreateOpen(true);
  }

  function clearFilters() {
    setKeywordDraft('');
    updateUrl((next) => {
      for (const key of [
        'status',
        'target',
        'target_scope',
        'repository_id',
        'priority',
        'kind',
        'module',
        'q',
        'mine',
        'page',
      ]) {
        next.delete(key);
      }
    });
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

      <Card className="rounded-xl border-card-border p-4 sm:px-[18px]">
        <CardContent className="space-y-3.5">
          <SegmentedNav
            ariaLabel="优化反馈状态筛选"
            items={STATUS_TABS.map((tab) => {
              const hasCounts = Object.keys(counts).length > 0;
              return {
                value: tab.value,
                label: tab.label,
                count: tab.value
                  ? (counts[tab.value] ?? (hasCounts ? 0 : null))
                  : (counts.total ?? counts.all ?? (hasCounts ? 0 : null)),
              };
            })}
            onChange={(val) =>
              updateUrl((next) => {
                next.delete('page');
                if (val) next.set('status', val);
                else next.delete('status');
              })
            }
            value={filter.status}
          />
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
                className="h-9 min-w-[140px] rounded-md border border-input bg-surface px-2.5 text-[13px]"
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
                <option value="">全部反馈目标</option>
                <option value="platform">平台本身</option>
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
                    {repo.name}
                  </option>
                ))}
              </select>
            ) : null}

            <select
              aria-label="优先级筛选"
              className="h-9 min-w-[120px] rounded-md border border-input bg-surface px-2.5 text-[13px]"
              onChange={(e) =>
                updateUrl((next) => {
                  next.delete('page');
                  if (e.target.value) next.set('priority', e.target.value);
                  else next.delete('priority');
                })
              }
              value={filter.priority}
            >
              <option value="">全部优先级</option>
              {FEEDBACK_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABELS[p]}
                </option>
              ))}
            </select>

            <select
              aria-label="类型筛选"
              className="h-9 min-w-[120px] rounded-md border border-input bg-surface px-2.5 text-[13px]"
              onChange={(e) =>
                updateUrl((next) => {
                  next.delete('page');
                  if (e.target.value) next.set('kind', e.target.value);
                  else next.delete('kind');
                })
              }
              value={filter.kind}
            >
              <option value="">全部类型</option>
              {FEEDBACK_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k] ?? k}
                </option>
              ))}
            </select>

            <select
              aria-label="模块筛选"
              className="h-9 min-w-[120px] rounded-md border border-input bg-surface px-2.5 text-[13px]"
              onChange={(e) =>
                updateUrl((next) => {
                  next.delete('page');
                  if (e.target.value) next.set('module', e.target.value);
                  else next.delete('module');
                })
              }
              value={filter.module}
            >
              <option value="">全部模块</option>
              {FEEDBACK_MODULES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <Input
              aria-label="搜索反馈"
              className="h-9 w-[260px] max-w-full rounded-md border-input bg-surface text-[13px]"
              onChange={(e) => setKeywordDraft(e.target.value)}
              placeholder="搜索标题、描述或编号…"
              value={keywordDraft}
            />

            <Button className="h-9" size="sm" type="submit" variant="outline">
              搜索
            </Button>
            <label className="flex items-center gap-2 text-[13px]">
              <input
                checked={filter.mine}
                className="size-4 accent-primary"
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
            <div className="space-y-2 px-4 py-10 text-center">
              <h2 className="font-semibold">
                {hasFilters ? '没有符合条件的优化反馈' : '暂无优化反馈'}
              </h2>
              {hasFilters ? (
                <Button onClick={clearFilters} size="sm" variant="outline">
                  清空筛选
                </Button>
              ) : (
                <>
                  <p className="text-sm text-muted">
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
              <Table className="min-w-[820px] table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[30%]">议题 / 模块</TableHead>
                    <TableHead className="w-[16%]">反馈目标</TableHead>
                    <TableHead className="w-[11%]">优先级</TableHead>
                    <TableHead className="w-[21%]">进度</TableHead>
                    <TableHead className="w-[15%]">提交人</TableHead>
                    <TableHead className="w-[76px] text-right">操作</TableHead>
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
                    const targetText =
                      targetScope === 'repository'
                        ? repoName || '项目名称待确认'
                        : '平台本身';

                    return (
                      <TableRow
                        className="cursor-pointer"
                        key={item.id}
                        onClick={() => selectIssue(item.id)}
                      >
                        <TableCell className="py-3 align-top">
                          <div className="min-w-0 space-y-1">
                            <strong
                              className="block truncate text-[13.5px] font-semibold text-foreground"
                              title={item.title}
                            >
                              {item.title}
                            </strong>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                              <span className="font-mono">#{item.id}</span>
                              <span>{item.module ?? '其他'}</span>
                              <Badge variant="outline">
                                {KIND_LABELS[item.kind ?? ''] ??
                                  item.kind ??
                                  '优化'}
                              </Badge>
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
                        <TableCell
                          className="truncate py-3 align-top text-[13px] text-foreground"
                          title={targetText}
                        >
                          {targetText}
                        </TableCell>
                        <TableCell className="py-3 align-top">
                          {item.priority ? (
                            <Badge
                              variant={priorityBadgeVariant(item.priority)}
                            >
                              {item.priority}
                            </Badge>
                          ) : (
                            <span className="text-xs text-subtle">—</span>
                          )}
                        </TableCell>
                        <TableCell className="py-3 align-top">
                          <MiniProgress
                            status={item.status}
                            summary={progressSummary}
                          />
                        </TableCell>
                        <TableCell className="py-3 align-top text-xs">
                          <div className="truncate font-medium text-foreground">
                            {reporterName}
                          </div>
                          <div className="mt-0.5 text-[11.5px] text-subtle tabular-nums">
                            {formatFeedbackTime(item.created_at)}
                          </div>
                        </TableCell>
                        <TableCell
                          className="py-3 text-right align-top"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <TableIconActions className="justify-end">
                            {session.canEdit && isPendingReview ? (
                              <TableIconButton
                                hint="去审核"
                                icon={
                                  <ClipboardCheck className="size-[15px]" />
                                }
                                label="去审核"
                                onClick={() => selectIssue(item.id)}
                                tone="primary"
                              />
                            ) : (
                              <TableIconButton
                                hint="查看详情"
                                icon={<Eye className="size-[15px]" />}
                                label="查看详情"
                                onClick={() => selectIssue(item.id)}
                              />
                            )}
                          </TableIconActions>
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

      {/* 提交优化反馈弹窗（560px，支持拖拽/选择/全局 Ctrl+V 粘贴截图、取消中断与草稿防丢） */}
      <Dialog
        onOpenChange={(next) => {
          if (!next) requestCloseCreate();
        }}
        open={createOpen}
      >
        <DialogContent className="top-[min(108px,13dvh)] max-h-[calc(100dvh-124px)] w-[calc(100%-1rem)] max-w-[560px] translate-y-0 gap-2 rounded-lg py-5 sm:top-[min(100px,10dvh)] sm:max-h-[85dvh]">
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
                disabled={uploading || attachments.length >= MAX_ATTACHMENTS}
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
                  {uploading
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
                disabled={createMutation.isPending}
                onClick={requestCloseCreate}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button
                disabled={createMutation.isPending || uploading}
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
