'use client';

import { useQuery } from '@tanstack/react-query';
import { ExternalLink, RefreshCw, Send } from 'lucide-react';
import { useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { CopyButton } from '@/components/shared/copy-button';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
  useAdvanceFeedbackProgress,
  usePostFeedbackComment,
  useRetryFeedbackAutomation,
  useReviewFeedbackIssue,
} from '../api/mutations';
import { feedbackDetailQuery } from '../api/queries';
import { FEEDBACK_PRIORITIES } from '../schema';
import { FeedbackAttachmentPreview } from './feedback-attachment-preview';

const PROGRESS_STEPS = [
  { key: 'pending_review', label: '待审核' },
  { key: 'analyzing', label: '分析中' },
  { key: 'developing', label: '开发中' },
  { key: 'verifying', label: '验证中' },
  { key: 'resolved', label: '已解决' },
] as const;

const AUTOMATION_STAGES = [
  { key: 'queued', label: '排队' },
  { key: 'analyzing', label: '方案分析' },
  { key: 'drafting', label: '草稿生成' },
  { key: 'pushing', label: '分支/MR 创建' },
  { key: 'completed', label: '完成' },
] as const;

function stepIndex(status: string): number {
  const idx = PROGRESS_STEPS.findIndex((step) => step.key === status);
  return Math.max(idx, 0);
}

/** 优化反馈详情抽屉：6 步进度、管理员审核（乐观锁）、进度推进、5 阶段 AI 自动化与评论时间线。 */
export function FeedbackDetailSheet({
  issueId,
  onOpenChange,
}: {
  issueId: number | null;
  onOpenChange: (open: boolean) => void;
}) {
  const session = useWorkspaceSession();
  const detailQuery = useQuery({
    ...feedbackDetailQuery(issueId ?? 0),
    enabled: issueId !== null,
  });

  const reviewMutation = useReviewFeedbackIssue();
  const progressMutation = useAdvanceFeedbackProgress();
  const commentMutation = usePostFeedbackComment();
  const retryAutomation = useRetryFeedbackAutomation();

  const [reviewPriority, setReviewPriority] = useState<
    'P0' | 'P1' | 'P2' | 'P3'
  >('P2');
  const [reviewNote, setReviewNote] = useState('');
  const [nextStatus, setNextStatus] = useState<
    'analyzing' | 'developing' | 'verifying' | 'resolved'
  >('developing');
  const [progressNote, setProgressNote] = useState('');
  const [refLabel, setRefLabel] = useState('');
  const [refUrl, setRefUrl] = useState('');
  const [commentText, setCommentText] = useState('');
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const detail = detailQuery.data;
  const status = String(detail?.status ?? 'pending_review');
  const revision =
    typeof detail?.revision === 'number' ? detail.revision : null;
  const attachments = Array.isArray(detail?.attachments)
    ? (detail.attachments as Array<Record<string, unknown>>)
    : [];
  const comments = Array.isArray(detail?.comments)
    ? (detail.comments as Array<Record<string, unknown>>)
    : [];
  const automation = (detail?.automation ?? null) as Record<
    string,
    unknown
  > | null;

  async function handleReview(decision: 'approve' | 'reject') {
    if (!issueId) return;
    setActionMsg(null);
    setActionErr(null);
    try {
      await reviewMutation.mutateAsync({
        issueId,
        body: {
          decision,
          expected_revision: revision,
          priority: reviewPriority,
          note: reviewNote.trim() || undefined,
        },
      });
      setReviewNote('');
      setActionMsg(decision === 'approve' ? '已审核通过' : '已驳回该反馈');
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : '审核操作失败');
    }
  }

  async function handleAdvanceProgress(event: React.FormEvent) {
    event.preventDefault();
    if (!issueId) return;
    setActionMsg(null);
    setActionErr(null);
    try {
      await progressMutation.mutateAsync({
        issueId,
        body: {
          expected_revision: revision,
          status: nextStatus,
          note: progressNote.trim() || undefined,
          ref_label: refLabel.trim() || null,
          ref_url: refUrl.trim() || null,
        },
      });
      setProgressNote('');
      setRefLabel('');
      setRefUrl('');
      setActionMsg('已更新反馈进度');
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : '更新进度失败');
    }
  }

  async function handleCommentSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!issueId || !commentText.trim()) return;
    setActionMsg(null);
    setActionErr(null);
    try {
      await commentMutation.mutateAsync({
        issueId,
        body: { content: commentText.trim() },
      });
      setCommentText('');
      setActionMsg('评论已发表');
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : '发表评论失败');
    }
  }

  const currentIdx = stepIndex(status);
  const autoBranch =
    typeof automation?.branch_name === 'string' ? automation.branch_name : '';
  const autoMrUrl =
    typeof automation?.mr_url === 'string' ? automation.mr_url : '';
  const autoStatus = String(automation?.status ?? '');

  return (
    <Sheet onOpenChange={onOpenChange} open={issueId !== null}>
      <SheetContent className="max-w-2xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>优化反馈 #{issueId ?? ''}</SheetTitle>
          <SheetDescription>
            查看完整描述、附件截图、AI 自动化草稿进度与审核评论时间线。
          </SheetDescription>
        </SheetHeader>

        {detailQuery.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : detail ? (
          <div className="space-y-4 text-xs">
            {/* 6 步进度条 */}
            <div className="space-y-1.5 rounded-lg border border-border bg-secondary/20 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-foreground">
                  {String(detail.title ?? '无标题')}
                </div>
                <div className="flex items-center gap-1.5">
                  {detail.priority ? (
                    <Badge variant="outline">{String(detail.priority)}</Badge>
                  ) : null}
                  <Badge
                    variant={
                      status === 'resolved'
                        ? 'success'
                        : status === 'rejected'
                          ? 'destructive'
                          : 'warning'
                    }
                  >
                    {status === 'rejected'
                      ? '已驳回'
                      : (PROGRESS_STEPS[currentIdx]?.label ?? status)}
                  </Badge>
                </div>
              </div>

              {status !== 'rejected' ? (
                <div className="grid grid-cols-5 gap-1 pt-2">
                  {PROGRESS_STEPS.map((step, idx) => (
                    <div className="space-y-1" key={step.key}>
                      <div
                        className={`h-1.5 rounded-full ${
                          idx <= currentIdx ? 'bg-accent' : 'bg-border'
                        }`}
                      />
                      <div className="text-center text-[10px] text-muted">
                        {step.label}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              <p className="whitespace-pre-wrap pt-2 text-foreground/90">
                {String(detail.description ?? '')}
              </p>

              {attachments.length > 0 ? (
                <div className="flex flex-wrap gap-2 pt-2">
                  {attachments.map((att) => {
                    const id = Number(att.id ?? 0);
                    return id > 0 ? (
                      <FeedbackAttachmentPreview
                        attachmentId={id}
                        filename={
                          typeof att.filename === 'string'
                            ? att.filename
                            : undefined
                        }
                        key={id}
                      />
                    ) : null;
                  })}
                </div>
              ) : null}
            </div>

            {actionMsg ? (
              <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-success">
                {actionMsg}
              </div>
            ) : null}
            {actionErr ? (
              <div
                className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-danger"
                role="alert"
              >
                {actionErr}
              </div>
            ) : null}

            {/* AI 自动化 5 阶段卡片 */}
            {automation ? (
              <div className="space-y-2 rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    AI 自动化处理
                  </span>
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        autoStatus === 'completed'
                          ? 'success'
                          : autoStatus === 'failed'
                            ? 'destructive'
                            : 'secondary'
                      }
                    >
                      {autoStatus || '未启动'}
                    </Badge>
                    {session.canEdit &&
                    issueId &&
                    (autoStatus === 'failed' || autoStatus === 'completed') ? (
                      <Button
                        disabled={retryAutomation.isPending}
                        onClick={() => retryAutomation.mutate(issueId)}
                        size="sm"
                        variant="outline"
                      >
                        <RefreshCw className="mr-1 size-3" />
                        重试自动化
                      </Button>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {AUTOMATION_STAGES.map((stage) => (
                    <Badge
                      key={stage.key}
                      variant={stage.key === autoStatus ? 'default' : 'outline'}
                    >
                      {stage.label}
                    </Badge>
                  ))}
                </div>
                {autoBranch ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded bg-secondary px-2 py-0.5 font-mono text-[11px]">
                      git checkout {autoBranch}
                    </code>
                    <CopyButton
                      label="复制切分支命令"
                      value={`git checkout ${autoBranch}`}
                    />
                  </div>
                ) : null}
                {autoMrUrl ? (
                  <a
                    className="inline-flex items-center gap-1 text-accent hover:underline"
                    href={autoMrUrl}
                    rel="noreferrer"
                    target="_blank"
                  >
                    打开 Draft MR <ExternalLink className="size-3" />
                  </a>
                ) : null}
                {automation.error ? (
                  <p className="text-danger">{String(automation.error)}</p>
                ) : null}
              </div>
            ) : null}

            {/* 管理员审核面板 */}
            {session.canEdit && status === 'pending_review' ? (
              <div className="space-y-2 rounded-lg border border-border p-3">
                <div className="font-semibold text-foreground">管理员审核</div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="审核优先级"
                    className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                    onChange={(e) =>
                      setReviewPriority(
                        e.target.value as 'P0' | 'P1' | 'P2' | 'P3',
                      )
                    }
                    value={reviewPriority}
                  >
                    {FEEDBACK_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                  <Input
                    aria-label="审核说明"
                    className="h-8 flex-1 text-xs"
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="填写审核意见（可选）"
                    value={reviewNote}
                  />
                </div>
                <div className="flex gap-2">
                  <Button
                    disabled={reviewMutation.isPending}
                    onClick={() => void handleReview('approve')}
                    size="sm"
                  >
                    审核通过
                  </Button>
                  <Button
                    disabled={reviewMutation.isPending}
                    onClick={() => void handleReview('reject')}
                    size="sm"
                    variant="destructive"
                  >
                    驳回
                  </Button>
                </div>
              </div>
            ) : null}

            {/* 管理员进度推进 */}
            {session.canEdit &&
            status !== 'pending_review' &&
            status !== 'rejected' ? (
              <form
                className="space-y-2 rounded-lg border border-border p-3"
                onSubmit={handleAdvanceProgress}
              >
                <div className="font-semibold text-foreground">
                  推进处理进度
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <select
                    aria-label="目标阶段"
                    className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                    onChange={(e) =>
                      setNextStatus(
                        e.target.value as
                          | 'analyzing'
                          | 'developing'
                          | 'verifying'
                          | 'resolved',
                      )
                    }
                    value={nextStatus}
                  >
                    <option value="analyzing">分析中</option>
                    <option value="developing">开发中</option>
                    <option value="verifying">验证中</option>
                    <option value="resolved">已解决</option>
                  </select>
                  <Input
                    aria-label="进度说明"
                    className="h-8 text-xs"
                    onChange={(e) => setProgressNote(e.target.value)}
                    placeholder="进度动态说明"
                    value={progressNote}
                  />
                  <Input
                    aria-label="关联标签"
                    className="h-8 text-xs"
                    onChange={(e) => setRefLabel(e.target.value)}
                    placeholder="关联 MR / Commit 标签（可选）"
                    value={refLabel}
                  />
                  <Input
                    aria-label="关联链接"
                    className="h-8 text-xs"
                    onChange={(e) => setRefUrl(e.target.value)}
                    placeholder="https://...（可选）"
                    value={refUrl}
                  />
                </div>
                <Button
                  disabled={progressMutation.isPending}
                  size="sm"
                  type="submit"
                >
                  {progressMutation.isPending ? '保存中…' : '更新进度'}
                </Button>
              </form>
            ) : null}

            {/* 评论时间线与发表 */}
            <div className="space-y-2 border-t border-border pt-3">
              <div className="font-semibold text-foreground">
                讨论记录（{comments.length}）
              </div>
              {comments.length === 0 ? (
                <p className="text-muted">暂无评论记录。</p>
              ) : (
                <div className="space-y-2">
                  {comments.map((comment) => (
                    <div
                      className="rounded-lg border border-border px-3 py-2"
                      key={String(
                        comment.id ??
                          `${String(comment.author ?? '')}-${String(comment.created_at ?? '')}`,
                      )}
                    >
                      <div className="flex items-center justify-between text-[11px] text-muted">
                        <span className="font-medium text-foreground">
                          {String(comment.author ?? '系统')}
                        </span>
                        <span>{String(comment.created_at ?? '')}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-foreground">
                        {String(comment.content ?? '')}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <form className="flex gap-2 pt-1" onSubmit={handleCommentSubmit}>
                <Input
                  aria-label="发表评论"
                  className="h-9 text-xs"
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="补充复现步骤或处理进展…"
                  value={commentText}
                />
                <Button
                  disabled={commentMutation.isPending || !commentText.trim()}
                  size="sm"
                  type="submit"
                >
                  <Send className="mr-1 size-3.5" />
                  发送
                </Button>
              </form>
            </div>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
