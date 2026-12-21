'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useBatchEnqueueMrs, useEnqueueMrBackfill } from '../api/mutations';
import { mrBackfillsListQuery } from '../api/queries';

export interface MrTriggerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  repositories: Array<{ id: number; name: string; enabled?: boolean | number }>;
  canBatchById?: boolean;
  disabled?: boolean;
}

function parseMrIids(raw: string): number[] {
  const unique = new Set<number>();
  for (const part of raw.split(/[\s,，;；!]+/)) {
    const trimmed = part.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (num > 0) unique.add(num);
    }
  }
  return Array.from(unique);
}

function formatDatetimeLocal(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function getDefaultDateRange(): { since: string; until: string } {
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  return {
    since: formatDatetimeLocal(sevenDaysAgo),
    until: formatDatetimeLocal(now),
  };
}

/** 补触发已合并 MR 抽屉：支持按 MR 编号批量补触发与按时间范围补审（最多 31 天）。 */
export function MrTriggerSheet({
  open,
  onOpenChange,
  repositories,
  canBatchById = true,
  disabled = false,
}: MrTriggerSheetProps) {
  const [activeTab, setActiveTab] = useState<'by-id' | 'by-range'>(
    canBatchById ? 'by-id' : 'by-range',
  );
  const [repositoryId, setRepositoryId] = useState<string>('');
  const [mrInput, setMrInput] = useState('');
  const [defaultRange] = useState(() => getDefaultDateRange());
  const [sinceDate, setSinceDate] = useState(defaultRange.since);
  const [untilDate, setUntilDate] = useState(defaultRange.until);
  const [confirmBackfillOpen, setConfirmBackfillOpen] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const enabledRepositories = repositories.filter(
    (repo) => repo.enabled === undefined || Boolean(repo.enabled),
  );
  const selectableRepos =
    activeTab === 'by-id' ? enabledRepositories : repositories;

  const batchEnqueue = useBatchEnqueueMrs();
  const backfillEnqueue = useEnqueueMrBackfill();
  const backfillsQuery = useQuery({
    ...mrBackfillsListQuery(),
    enabled: open,
  });

  const parsedIds = parseMrIids(mrInput);
  const repoIdNum = repositoryId ? Number(repositoryId) : null;

  function validateRange(): string | null {
    if (!sinceDate || !untilDate) return '请选择开始和结束时间';
    const start = new Date(sinceDate);
    const end = new Date(untilDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return '时间格式无效';
    }
    if (end.getTime() <= start.getTime()) {
      return '结束时间必须晚于开始时间';
    }
    const diffDays = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
    if (diffDays > 31) {
      return '单次时间范围补审不能超过 31 天';
    }
    return null;
  }

  async function handleBatchSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFeedbackMessage(null);
    setErrorMessage(null);
    if (!repoIdNum) {
      setErrorMessage('请先选择目标项目');
      return;
    }
    if (parsedIds.length === 0) {
      setErrorMessage('请至少输入一个有效的 MR 编号（如 12, 18）');
      return;
    }
    try {
      const result = await batchEnqueue.mutateAsync({
        repositoryId: repoIdNum,
        ids: parsedIds,
      });
      const count = Array.isArray(result) ? result.length : parsedIds.length;
      setFeedbackMessage(`已提交 ${count} 个 MR 的补触发请求`);
      setMrInput('');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : '批量补触发失败，请稍后重试',
      );
    }
  }

  function handleBackfillSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFeedbackMessage(null);
    setErrorMessage(null);
    if (!repoIdNum) {
      setErrorMessage('请先选择目标项目');
      return;
    }
    const rangeError = validateRange();
    if (rangeError) {
      setErrorMessage(rangeError);
      return;
    }
    setConfirmBackfillOpen(true);
  }

  async function confirmBackfillSubmit() {
    if (!repoIdNum) return;
    setConfirmBackfillOpen(false);
    try {
      await backfillEnqueue.mutateAsync({
        repositoryId: repoIdNum,
        body: {
          since: new Date(sinceDate).toISOString(),
          until: new Date(untilDate).toISOString(),
        },
      });
      setFeedbackMessage('已创建按时间范围补审任务，下方列表将自动刷新进度');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : '创建补审任务失败，请稍后重试',
      );
    }
  }

  const backfills = backfillsQuery.data ?? [];

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetContent className="grid h-full max-w-xl grid-rows-[auto_minmax(0,1fr)_auto] gap-4 overflow-hidden">
        <SheetHeader>
          <SheetTitle>补触发已合并 MR</SheetTitle>
          <SheetDescription>
            对历史已合并或遗漏的 MR 手动补充代码评审任务，支持按编号或时间区间。
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
          <div className="space-y-1.5">
            <label
              className="block text-xs font-medium text-foreground"
              htmlFor="mr-trigger-repo"
            >
              目标项目
            </label>
            <select
              className="h-9 w-full rounded-lg border border-input bg-surface px-3 text-sm text-foreground outline-none focus:border-accent"
              disabled={disabled}
              id="mr-trigger-repo"
              onChange={(e) => setRepositoryId(e.target.value)}
              value={repositoryId}
            >
              <option value="">请选择项目</option>
              {selectableRepos.map((repo) => (
                <option key={repo.id} value={String(repo.id)}>
                  {repo.name}
                </option>
              ))}
            </select>
          </div>

          {errorMessage ? (
            <div
              className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger"
              role="alert"
            >
              {errorMessage}
            </div>
          ) : null}

          {feedbackMessage ? (
            <div className="rounded-lg border border-success-border bg-success-soft px-3 py-2 text-xs text-success">
              {feedbackMessage}
            </div>
          ) : null}

          <Tabs
            onValueChange={(next) =>
              setActiveTab(next === 'by-range' ? 'by-range' : 'by-id')
            }
            value={canBatchById ? activeTab : 'by-range'}
          >
            {canBatchById ? (
              <TabsList className="w-full">
                <TabsTrigger className="flex-1" value="by-id">
                  按 MR 编号
                </TabsTrigger>
                <TabsTrigger className="flex-1" value="by-range">
                  按时间范围
                </TabsTrigger>
              </TabsList>
            ) : null}

            {canBatchById ? (
              <TabsContent className="space-y-3 pt-2" value="by-id">
                <form
                  className="space-y-3"
                  id="mr-batch-trigger-form"
                  onSubmit={handleBatchSubmit}
                >
                  <div className="space-y-1.5">
                    <label
                      className="block text-xs font-medium text-foreground"
                      htmlFor="mr-iids-textarea"
                    >
                      MR 编号（支持逗号、空格或换行分隔）
                    </label>
                    <textarea
                      className="min-h-24 w-full rounded-lg border border-input bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
                      disabled={disabled || batchEnqueue.isPending}
                      id="mr-iids-textarea"
                      onChange={(e) => setMrInput(e.target.value)}
                      placeholder="例如：101, 102, 108"
                      value={mrInput}
                    />
                    <p className="text-xs text-muted">
                      已解析 {parsedIds.length} 个 MR 编号
                      {parsedIds.length > 0
                        ? `：!${parsedIds.slice(0, 8).join(', !')}${parsedIds.length > 8 ? '…' : ''}`
                        : ''}
                    </p>
                  </div>
                </form>
              </TabsContent>
            ) : null}

            <TabsContent className="space-y-4 pt-2" value="by-range">
              <form
                className="space-y-3"
                id="mr-backfill-trigger-form"
                onSubmit={handleBackfillSubmit}
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      className="block text-xs font-medium text-foreground"
                      htmlFor="mr-backfill-since"
                    >
                      开始时间
                    </label>
                    <Input
                      disabled={disabled || backfillEnqueue.isPending}
                      id="mr-backfill-since"
                      onChange={(e) => setSinceDate(e.target.value)}
                      type="datetime-local"
                      value={sinceDate}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      className="block text-xs font-medium text-foreground"
                      htmlFor="mr-backfill-until"
                    >
                      结束时间（最多 31 天）
                    </label>
                    <Input
                      disabled={disabled || backfillEnqueue.isPending}
                      id="mr-backfill-until"
                      onChange={(e) => setUntilDate(e.target.value)}
                      type="datetime-local"
                      value={untilDate}
                    />
                  </div>
                </div>
              </form>

              <div className="space-y-2 border-t border-border pt-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-foreground">
                    近期区间补审记录
                  </h3>
                  <Button
                    onClick={() => void backfillsQuery.refetch()}
                    size="sm"
                    variant="ghost"
                  >
                    刷新
                  </Button>
                </div>
                {backfills.length === 0 ? (
                  <p className="text-xs text-muted">暂无区间补审记录</p>
                ) : (
                  <div className="space-y-2">
                    {backfills.slice(0, 8).map((item, idx) => {
                      const id = String(item.id ?? idx);
                      const status = String(item.status ?? 'unknown');
                      const repoName = String(
                        item.repository_name ??
                          `项目 #${String(item.repository_id ?? '-')}`,
                      );
                      const matched = Number(
                        item.scanned ?? item.matched_count ?? 0,
                      );
                      const enqueued = Number(
                        item.enqueued ?? item.enqueued_count ?? 0,
                      );
                      const errText =
                        typeof item.error === 'string' ? item.error : '';
                      const isDone =
                        status === 'done' ||
                        status === 'completed' ||
                        status === 'complete';
                      return (
                        <div
                          className="space-y-1 rounded-lg border border-border bg-secondary/20 px-3 py-2 text-xs"
                          key={id}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-medium text-foreground">
                                #{id} · {repoName}
                              </div>
                              <div className="text-muted">
                                扫描 {matched} · 入队 {enqueued}
                              </div>
                            </div>
                            <Badge
                              variant={
                                isDone
                                  ? 'success'
                                  : status === 'failed'
                                    ? 'destructive'
                                    : 'secondary'
                              }
                            >
                              {isDone
                                ? '已完成'
                                : status === 'failed'
                                  ? '失败'
                                  : status === 'running'
                                    ? '处理中'
                                    : status === 'queued'
                                      ? '排队中'
                                      : status}
                            </Badge>
                          </div>
                          {errText ? (
                            <p className="text-[11px] text-danger">{errText}</p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
          <Button
            onClick={() => onOpenChange(false)}
            size="default"
            type="button"
            variant="outline"
          >
            取消
          </Button>
          {canBatchById && activeTab === 'by-id' ? (
            <Button
              disabled={
                disabled ||
                batchEnqueue.isPending ||
                !repoIdNum ||
                parsedIds.length === 0
              }
              form="mr-batch-trigger-form"
              size="default"
              type="submit"
            >
              {batchEnqueue.isPending ? '提交中…' : '补触发 MR'}
            </Button>
          ) : (
            <Button
              disabled={
                disabled ||
                backfillEnqueue.isPending ||
                !repoIdNum ||
                !sinceDate ||
                !untilDate
              }
              form="mr-backfill-trigger-form"
              size="default"
              type="submit"
            >
              {backfillEnqueue.isPending ? '创建中…' : '创建区间补审任务'}
            </Button>
          )}
        </div>
      </SheetContent>

      <Dialog onOpenChange={setConfirmBackfillOpen} open={confirmBackfillOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认按时间范围批量补审</DialogTitle>
            <DialogDescription>
              将扫描选定项目在 {sinceDate.replace('T', ' ')} 至{' '}
              {untilDate.replace('T', ' ')} 期间已合并的 MR
              并批量入队评审，可能消耗较多模型额度。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setConfirmBackfillOpen(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={backfillEnqueue.isPending}
              onClick={() => void confirmBackfillSubmit()}
              type="button"
            >
              {backfillEnqueue.isPending ? '提交中…' : '确认创建补审任务'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Sheet>
  );
}
