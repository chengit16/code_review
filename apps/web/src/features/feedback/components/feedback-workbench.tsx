'use client';

import { useQuery } from '@tanstack/react-query';
import { ImagePlus, Plus, RefreshCw, X } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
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
  { value: 'verifying', label: '验证中' },
  { value: 'resolved', label: '已解决' },
  { value: 'rejected', label: '已驳回' },
] as const;

const STATUS_PROGRESS: Record<string, number> = {
  pending_review: 1,
  analyzing: 2,
  developing: 3,
  verifying: 4,
  resolved: 5,
  rejected: 0,
};

const KIND_LABELS: Record<string, string> = {
  bug: '缺陷',
  optimization: '体验优化',
  feature: '新需求',
};

const MAX_ATTACHMENTS = 5;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

function parseFilter(params: URLSearchParams): FeedbackFilterKey {
  return {
    status: params.get('status') ?? '',
    priority: params.get('priority') ?? '',
    kind: params.get('kind') ?? '',
    module: params.get('module') ?? '',
    targetScope: params.get('target_scope') ?? '',
    repositoryId: params.get('repository_id') ?? '',
    q: params.get('q') ?? '',
    mine: params.get('mine') === '1' || params.get('mine') === 'true',
    page: Math.max(1, Number(params.get('page')) || 1),
    pageSize: Math.min(
      100,
      Math.max(10, Number(params.get('page_size')) || 20),
    ),
  };
}

/** 优化反馈工作台：1:1 对齐 8781 七态筛选、范围过滤、剪贴板截图粘贴提交与详情生命周期抽屉。 */
export function FeedbackWorkbench() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const filter = useMemo(() => parseFilter(searchParams), [searchParams]);
  const [keywordDraft, setKeywordDraft] = useState(filter.q);
  const [detailIssueId, setDetailIssueId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // 提交表单状态
  const [targetScope, setTargetScope] = useState<'platform' | 'repository'>(
    'platform',
  );
  const [repoId, setRepoId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] =
    useState<(typeof FEEDBACK_KINDS)[number]>('optimization');
  const [moduleName, setModuleName] =
    useState<(typeof FEEDBACK_MODULES)[number]>('评审发现');
  const [priority, setPriority] =
    useState<(typeof FEEDBACK_PRIORITIES)[number]>('P2');
  const [attachments, setAttachments] = useState<
    Array<{ id: number; name: string }>
  >([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);

  const listQuery = useQuery(feedbackListQuery(filter));
  const targetsQuery = useQuery(feedbackTargetsQuery());
  const createMutation = useCreateFeedbackIssue();
  const uploadMutation = useUploadFeedbackAttachment();

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / filter.pageSize));
  const counts = listQuery.data?.status_counts ?? listQuery.data?.counts ?? {};
  const repositories = targetsQuery.data?.repositories ?? [];

  function updateUrl(mutator: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(searchParams.toString());
    mutator(next);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  async function uploadImageFiles(files: File[]) {
    setFormError(null);
    for (const file of files) {
      if (attachments.length >= MAX_ATTACHMENTS) {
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
        setAttachments((prev) => [
          ...prev,
          { id: res.id, name: res.filename ?? file.name },
        ]);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : '截图上传失败');
      }
    }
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
    if (targetScope === 'repository' && !repoId) {
      setFormError('反馈范围为具体项目时，请选择目标项目');
      return;
    }
    try {
      await createMutation.mutateAsync({
        ...parsed.data,
        target_scope: targetScope,
        repository_id:
          targetScope === 'repository' && repoId ? Number(repoId) : null,
        attachment_ids: attachments.map((item) => item.id),
      });
      setTitle('');
      setDescription('');
      setAttachments([]);
      setCreateOpen(false);
      setSubmitNotice('反馈已提交，感谢共建！');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '提交反馈失败');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_TABS.map((tab) => {
            const count = tab.value
              ? counts[tab.value]
              : (counts.total ?? total);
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
                size="sm"
                variant={filter.status === tab.value ? 'default' : 'outline'}
              >
                {tab.label}
                {count !== undefined ? (
                  <span className="ml-1.5 rounded bg-black/10 px-1 text-[11px]">
                    {count}
                  </span>
                ) : null}
              </Button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <Button
            onClick={() => {
              setFormError(null);
              setCreateOpen(true);
            }}
            size="sm"
          >
            <Plus className="mr-1.5 size-4" />
            提交反馈
          </Button>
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

      {submitNotice ? (
        <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
          {submitNotice}
        </div>
      ) : null}

      <Card>
        <CardContent className="space-y-4 pt-5">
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
            <select
              aria-label="反馈范围"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
              onChange={(e) =>
                updateUrl((next) => {
                  next.delete('page');
                  if (e.target.value) next.set('target_scope', e.target.value);
                  else next.delete('target_scope');
                })
              }
              value={filter.targetScope}
            >
              <option value="">全部范围</option>
              <option value="platform">平台优化</option>
              <option value="repository">业务项目</option>
            </select>

            <select
              aria-label="优先级筛选"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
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
                  {p}
                </option>
              ))}
            </select>

            <select
              aria-label="类型筛选"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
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
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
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
              className="h-9 w-48 text-xs"
              onChange={(e) => setKeywordDraft(e.target.value)}
              placeholder="搜索标题或内容…"
              value={keywordDraft}
            />

            <label className="flex items-center gap-1.5 text-xs text-muted">
              <input
                checked={filter.mine}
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

            <Button size="sm" type="submit" variant="secondary">
              查询
            </Button>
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
            <div className="py-12 text-center text-sm text-muted">
              暂无符合条件的优化反馈。
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ID</TableHead>
                    <TableHead>标题与模块</TableHead>
                    <TableHead>类型 / 优先级</TableHead>
                    <TableHead>进度</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => {
                    const segs = STATUS_PROGRESS[item.status] ?? 1;
                    return (
                      <TableRow key={item.id}>
                        <TableCell className="font-mono text-xs">
                          #{item.id}
                        </TableCell>
                        <TableCell>
                          <button
                            className="text-left font-medium text-foreground hover:text-accent hover:underline"
                            onClick={() => setDetailIssueId(item.id)}
                            type="button"
                          >
                            {item.title}
                          </button>
                          <div className="text-[11px] text-muted">
                            {item.module ?? '其他'}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <Badge variant="outline">
                              {KIND_LABELS[item.kind ?? ''] ??
                                item.kind ??
                                '优化'}
                            </Badge>
                            {item.priority ? (
                              <Badge variant="secondary">{item.priority}</Badge>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <div className="flex w-20 gap-0.5">
                              {[1, 2, 3, 4, 5].map((n) => (
                                <span
                                  className={`h-1.5 flex-1 rounded-full ${
                                    item.status === 'rejected'
                                      ? 'bg-danger/40'
                                      : n <= segs
                                        ? 'bg-accent'
                                        : 'bg-border'
                                  }`}
                                  key={n}
                                />
                              ))}
                            </div>
                            <span className="text-xs text-muted">
                              {STATUS_TABS.find((t) => t.value === item.status)
                                ?.label ?? item.status}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            onClick={() => setDetailIssueId(item.id)}
                            size="sm"
                            variant="ghost"
                          >
                            详情
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted">
            <span>
              共 <strong className="text-foreground">{total}</strong> 条反馈 ·
              第 {filter.page} / {totalPages} 页
            </span>
            <div className="flex items-center gap-2">
              <Button
                disabled={filter.page <= 1}
                onClick={() =>
                  updateUrl((next) => next.set('page', String(filter.page - 1)))
                }
                size="sm"
                variant="outline"
              >
                上一页
              </Button>
              <Button
                disabled={filter.page >= totalPages}
                onClick={() =>
                  updateUrl((next) => next.set('page', String(filter.page + 1)))
                }
                size="sm"
                variant="outline"
              >
                下一页
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <FeedbackDetailSheet
        issueId={detailIssueId}
        onOpenChange={(open) => {
          if (!open) setDetailIssueId(null);
        }}
      />

      {/* 提交优化反馈弹窗（支持 Ctrl/Cmd+V 粘贴截图） */}
      <Dialog onOpenChange={setCreateOpen} open={createOpen}>
        <DialogContent className="max-w-xl" onPaste={handlePaste}>
          <DialogHeader>
            <DialogTitle>提交优化反馈</DialogTitle>
            <DialogDescription>
              支持直接按 Ctrl/Cmd + V 粘贴页面截图（最多 {MAX_ATTACHMENTS}{' '}
              张，单张不超过 5 MB）。
            </DialogDescription>
          </DialogHeader>

          <form className="space-y-3" onSubmit={handleCreateSubmit}>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="fb-scope">
                  归属范围
                </label>
                <select
                  className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
                  id="fb-scope"
                  onChange={(e) =>
                    setTargetScope(e.target.value as 'platform' | 'repository')
                  }
                  value={targetScope}
                >
                  <option value="platform">平台优化</option>
                  <option value="repository">业务项目</option>
                </select>
              </div>

              {targetScope === 'repository' ? (
                <div className="space-y-1">
                  <label className="text-xs font-medium" htmlFor="fb-repo">
                    目标项目
                  </label>
                  <select
                    className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
                    id="fb-repo"
                    onChange={(e) => setRepoId(e.target.value)}
                    value={repoId}
                  >
                    <option value="">请选择项目</option>
                    {repositories.map((repo) => (
                      <option key={repo.id} value={String(repo.id)}>
                        {repo.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="space-y-1">
                  <label className="text-xs font-medium" htmlFor="fb-module">
                    所属模块
                  </label>
                  <select
                    className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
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
              )}

              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="fb-kind">
                  反馈类型
                </label>
                <select
                  className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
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
                <label className="text-xs font-medium" htmlFor="fb-priority">
                  期望优先级
                </label>
                <select
                  className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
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
                      {p}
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
                id="fb-title"
                onChange={(e) => setTitle(e.target.value)}
                placeholder="简要概括问题或优化建议"
                value={title}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium" htmlFor="fb-desc">
                详细描述（可在此直接 Ctrl/Cmd+V 粘贴截图）
              </label>
              <textarea
                className="min-h-28 w-full rounded-lg border border-input bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
                id="fb-desc"
                onChange={(e) => setDescription(e.target.value)}
                placeholder="描述期望行为、现象或任务编号…"
                value={description}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">
                  截图附件（{attachments.length}/{MAX_ATTACHMENTS}）
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-secondary">
                  <ImagePlus className="size-3.5" />
                  <span>
                    {uploadMutation.isPending ? '上传中…' : '选择图片'}
                  </span>
                  <input
                    accept="image/*"
                    className="sr-only"
                    disabled={
                      uploadMutation.isPending ||
                      attachments.length >= MAX_ATTACHMENTS
                    }
                    multiple
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      if (files.length > 0) void uploadImageFiles(files);
                      e.target.value = '';
                    }}
                    type="file"
                  />
                </label>
              </div>
              {attachments.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {attachments.map((att) => (
                    <span
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary/40 px-2 py-1 text-xs"
                      key={att.id}
                    >
                      {att.name}
                      <button
                        aria-label={`移除附件 ${att.name}`}
                        onClick={() =>
                          setAttachments((prev) =>
                            prev.filter((item) => item.id !== att.id),
                          )
                        }
                        type="button"
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            {formError ? (
              <p className="text-xs text-danger" role="alert">
                {formError}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                onClick={() => setCreateOpen(false)}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={createMutation.isPending} type="submit">
                {createMutation.isPending ? '提交中…' : '确认提交'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
