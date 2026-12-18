'use client';

import { useQuery } from '@tanstack/react-query';
import { ExternalLink, RefreshCw, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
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

const STATUS_LABELS: Record<string, string> = {
  pending_review: '待审核',
  analyzing: '分析中',
  developing: '开发中',
  verifying: '待验证',
  resolved: '已上线',
  rejected: '已驳回',
};

const KIND_LABELS: Record<string, string> = {
  bug: '缺陷',
  optimization: '体验优化',
  feature: '新需求',
};

const STAGE_LABELS: Record<string, string> = {
  pending: '等待中',
  queued: '排队中',
  running: '执行中',
  completed: '已完成',
  done: '已完成',
  failed: '失败',
  skipped: '已跳过',
};

const EVENT_TITLES: Record<string, string> = {
  created: '提交反馈',
  approved: '审核通过',
  rejected: '已驳回',
  progress: '进度更新',
  comment: '讨论评论',
  ai_analysis: 'AI 方案分析',
  ai_gitlab_issue: '创建 GitLab Issue',
  ai_branch: '创建开发分支',
  ai_draft_code: '生成代码草稿',
  ai_mr: '创建 Draft MR',
  ai_failed: 'AI 自动化失败',
};

function statusStepIndex(status: string): number {
  switch (status) {
    case 'pending_review':
      return 0;
    case 'rejected':
      return 1;
    case 'analyzing':
      return 2;
    case 'developing':
      return 3;
    case 'verifying':
      return 4;
    case 'resolved':
      return 5;
    default:
      return 0;
  }
}

/** 优化反馈详情抽屉：6 步进度、管理员审核（驳回原因必填）、上下文单步推进、5 阶段 AI 自动化与时间线。 */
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
  const [adminNote, setAdminNote] = useState('');
  const [commentText, setCommentText] = useState('');
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const detail = detailQuery.data;
  const detailPriority = detail?.priority;

  useEffect(() => {
    if (
      detailPriority === 'P0' ||
      detailPriority === 'P1' ||
      detailPriority === 'P2' ||
      detailPriority === 'P3'
    ) {
      setReviewPriority(detailPriority);
    }
    setAdminNote('');
    setCommentText('');
    setActionMsg(null);
    setActionErr(null);
  }, [detailPriority]);

  const status = String(detail?.status ?? 'pending_review');
  const revision =
    typeof detail?.revision === 'number' ? detail.revision : null;
  const attachments = Array.isArray(detail?.attachments)
    ? (detail.attachments as Array<Record<string, unknown>>)
    : [];
  const events = Array.isArray(detail?.events)
    ? (detail.events as Array<Record<string, unknown>>)
    : Array.isArray(detail?.comments)
      ? (detail.comments as Array<Record<string, unknown>>)
      : [];
  const latestRun = (detail?.latest_run ??
    detail?.automation ??
    null) as Record<string, unknown> | null;
  const analysisResult = (detail?.analysis_result ?? null) as Record<
    string,
    unknown
  > | null;

  async function handleReview(decision: 'approve' | 'reject') {
    if (!issueId) return;
    setActionMsg(null);
    setActionErr(null);
    if (decision === 'reject' && adminNote.trim().length < 2) {
      setActionErr('驳回时请填写至少 2 个字的驳回原因说明。');
      return;
    }
    try {
      await reviewMutation.mutateAsync({
        issueId,
        body: {
          decision,
          expected_revision: revision,
          priority: reviewPriority,
          note: adminNote.trim() || undefined,
        },
      });
      setAdminNote('');
      setActionMsg(
        decision === 'approve' ? '审核通过，已进入分析阶段' : '已驳回该议题',
      );
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : '审核操作失败');
    }
  }

  async function handleQuickProgress(
    targetStatus: 'developing' | 'verifying' | 'resolved' | null,
    fallbackNote?: string,
    successText?: string,
  ) {
    if (!issueId) return;
    setActionMsg(null);
    setActionErr(null);
    const noteText = adminNote.trim() || fallbackNote || '';
    if (targetStatus === null && !noteText) {
      setActionErr('仅追加动态时请先填写进展说明。');
      return;
    }
    try {
      await progressMutation.mutateAsync({
        issueId,
        body: {
          expected_revision: revision,
          ...(targetStatus ? { status: targetStatus } : {}),
          note: noteText || undefined,
        },
      });
      setAdminNote('');
      setActionMsg(successText ?? '已更新反馈进度');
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
      setActionMsg('已发表补充说明');
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : '发表评论失败');
    }
  }

  const isRejected = status === 'rejected';
  const currentIdx = statusStepIndex(status);
  const sixSteps = [
    '已提交',
    isRejected ? '已驳回' : '审核通过',
    '分析中',
    '开发中',
    '待验证',
    '已上线',
  ];

  const autoBranch = String(
    detail?.gitlab_branch_name ?? latestRun?.branch_name ?? '',
  );
  const autoBranchUrl = String(detail?.gitlab_branch_url ?? '');
  const autoMrUrl = String(detail?.gitlab_mr_url ?? latestRun?.mr_url ?? '');
  const autoMrIid = detail?.gitlab_mr_iid ? String(detail.gitlab_mr_iid) : '';
  const autoIssueUrl = String(detail?.gitlab_issue_url ?? '');
  const autoIssueIid = detail?.gitlab_issue_iid
    ? String(detail.gitlab_issue_iid)
    : '';
  const autoStatus = String(latestRun?.status ?? '');
  const runError = String(latestRun?.error_message ?? latestRun?.error ?? '');
  const hasAutomation = Boolean(
    latestRun ||
      analysisResult ||
      autoBranch ||
      autoMrUrl ||
      autoIssueUrl ||
      autoIssueIid,
  );
  const solutionSteps = Array.isArray(analysisResult?.solution_steps)
    ? (analysisResult.solution_steps as string[])
    : [];
  const testPoints = Array.isArray(analysisResult?.test_points)
    ? (analysisResult.test_points as string[])
    : [];

  return (
    <Sheet onOpenChange={onOpenChange} open={issueId !== null}>
      <SheetContent className="max-w-[620px] overflow-y-auto">
        <SheetHeader>
          <SheetTitle>
            {detail
              ? `#${String(detail.id ?? issueId)} ${String(detail.title ?? '')}`
              : `议题详情 #${issueId ?? ''}`}
          </SheetTitle>
          <SheetDescription>
            查看 6 阶段进度、AI 自动化流水线、附件截图与进展时间线。
          </SheetDescription>
        </SheetHeader>

        {detailQuery.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : detail ? (
          <div className="space-y-4 text-xs">
            {/* 标签与 6 步进度条 */}
            <div className="space-y-3 rounded-lg border border-border bg-secondary/20 p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline">
                  {detail.target_scope === 'repository' &&
                  detail.repository_name
                    ? String(detail.repository_name)
                    : '平台本身'}
                </Badge>
                {detail.priority ? (
                  <Badge variant="secondary">{String(detail.priority)}</Badge>
                ) : null}
                {detail.kind ? (
                  <Badge variant="outline">
                    {KIND_LABELS[String(detail.kind)] ?? String(detail.kind)}
                  </Badge>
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
                  {STATUS_LABELS[status] ?? status}
                </Badge>
                {detail.module ? (
                  <Badge variant="outline">{String(detail.module)}</Badge>
                ) : null}
                <span className="text-[11px] text-muted">
                  提交人：{String(detail.reporter_name ?? '-')} ·{' '}
                  {String(detail.created_at ?? '')}
                </span>
              </div>

              <div className="grid grid-cols-6 gap-1">
                {sixSteps.map((stepLabel, idx) => {
                  const isErrorStep = isRejected && idx === 1;
                  const isReached = idx <= currentIdx;
                  return (
                    <div className="space-y-1" key={stepLabel}>
                      <div
                        className={`h-1.5 rounded-full ${
                          isErrorStep
                            ? 'bg-danger'
                            : isReached
                              ? status === 'resolved'
                                ? 'bg-success'
                                : 'bg-accent'
                              : 'bg-border'
                        }`}
                      />
                      <div
                        className={`text-center text-[10px] ${
                          isErrorStep
                            ? 'font-medium text-danger'
                            : isReached
                              ? 'font-medium text-foreground'
                              : 'text-muted'
                        }`}
                      >
                        {stepLabel}
                      </div>
                    </div>
                  );
                })}
              </div>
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

            {/* 管理员审核面板 */}
            {session.canEdit && status === 'pending_review' ? (
              <div className="space-y-2 rounded-lg border border-border bg-surface p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    管理员审核
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-muted">定级</span>
                    <select
                      aria-label="审核优先级"
                      className="h-7 rounded-md border border-input bg-surface px-2 text-xs"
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
                  </div>
                </div>
                <textarea
                  aria-label="审核说明"
                  className="min-h-16 w-full rounded-md border border-input bg-surface px-2.5 py-1.5 text-xs outline-none focus:border-accent"
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder="填写审核意见（驳回时必填至少 2 字；通过后自动唤醒后台 Worker 执行分析与建分支）"
                  value={adminNote}
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={reviewMutation.isPending}
                    onClick={() => void handleReview('approve')}
                    size="sm"
                  >
                    审核通过并启动 AI 自动化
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

            {/* 管理员上下文单步进度推进 */}
            {session.canEdit &&
            ['analyzing', 'developing', 'verifying'].includes(status) ? (
              <div className="space-y-2 rounded-lg border border-border bg-surface p-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-foreground">
                    进度推进
                  </span>
                  <span className="text-muted">
                    当前：{STATUS_LABELS[status] ?? status}
                  </span>
                </div>
                <textarea
                  aria-label="进度说明"
                  className="min-h-16 w-full rounded-md border border-input bg-surface px-2.5 py-1.5 text-xs outline-none focus:border-accent"
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder="补充开发进展、测试验证结果或上线版本说明"
                  value={adminNote}
                />
                <div className="flex flex-wrap gap-2">
                  {status === 'analyzing' ? (
                    <Button
                      disabled={progressMutation.isPending}
                      onClick={() =>
                        void handleQuickProgress(
                          'developing',
                          undefined,
                          '已进入开发中',
                        )
                      }
                      size="sm"
                    >
                      切入开发中
                    </Button>
                  ) : null}
                  {status === 'developing' ? (
                    <Button
                      disabled={progressMutation.isPending}
                      onClick={() =>
                        void handleQuickProgress(
                          'verifying',
                          undefined,
                          '已进入待验证',
                        )
                      }
                      size="sm"
                    >
                      开发完成 → 待验证
                    </Button>
                  ) : null}
                  {status === 'verifying' ? (
                    <>
                      <Button
                        disabled={progressMutation.isPending}
                        onClick={() =>
                          void handleQuickProgress(
                            'resolved',
                            undefined,
                            '已标记上线解决',
                          )
                        }
                        size="sm"
                      >
                        验证通过 → 已上线
                      </Button>
                      <Button
                        disabled={progressMutation.isPending}
                        onClick={() =>
                          void handleQuickProgress(
                            'developing',
                            '验证未通过，退回开发继续处理',
                            '已退回开发中',
                          )
                        }
                        size="sm"
                        variant="outline"
                      >
                        退回开发中
                      </Button>
                    </>
                  ) : null}
                  <Button
                    disabled={progressMutation.isPending}
                    onClick={() =>
                      void handleQuickProgress(
                        null,
                        undefined,
                        '已补充进度动态',
                      )
                    }
                    size="sm"
                    variant="outline"
                  >
                    仅追加动态
                  </Button>
                </div>
              </div>
            ) : null}

            {/* AI 自动化 5 阶段卡片 */}
            {hasAutomation ? (
              <div className="space-y-2 rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    方案 B AI 自动化联动
                    {latestRun?.worker_id ? (
                      <span className="ml-1.5 font-mono text-[11px] font-normal text-muted">
                        · {String(latestRun.worker_id)}
                      </span>
                    ) : null}
                  </span>
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        autoStatus === 'completed' || autoStatus === 'done'
                          ? 'success'
                          : autoStatus === 'failed'
                            ? 'destructive'
                            : 'secondary'
                      }
                    >
                      {STAGE_LABELS[autoStatus] ?? (autoStatus || '就绪')}
                    </Badge>
                    {session.canEdit &&
                    issueId &&
                    (!latestRun || autoStatus === 'failed') ? (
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
                {latestRun ? (
                  <div className="grid grid-cols-5 gap-1.5">
                    {(
                      [
                        ['analysis_stage', '1. AI 分析'],
                        ['issue_stage', '2. GitLab Issue'],
                        ['branch_stage', '3. 开发分支'],
                        ['draft_code_stage', '4. 代码草稿'],
                        ['mr_stage', '5. Draft MR'],
                      ] as const
                    ).map(([field, label]) => {
                      const rawState = String(latestRun[field] ?? 'pending');
                      return (
                        <div
                          className="rounded border border-border bg-secondary/20 px-1.5 py-1.5 text-center"
                          key={field}
                        >
                          <div className="text-[10px] text-muted">{label}</div>
                          <div className="font-medium text-foreground">
                            {STAGE_LABELS[rawState] ?? rawState}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                {runError ? (
                  <div
                    className="rounded border border-danger/30 bg-danger/10 px-2.5 py-1.5 text-danger"
                    role="alert"
                  >
                    {runError}
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  {autoIssueUrl ? (
                    <a
                      className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-0.5 text-accent hover:underline"
                      href={autoIssueUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      GitLab #{autoIssueIid || 'Issue'}
                      <ExternalLink className="size-3" />
                    </a>
                  ) : null}
                  {autoBranch ? (
                    autoBranchUrl ? (
                      <a
                        className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-0.5 font-mono text-[11px] text-accent hover:underline"
                        href={autoBranchUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        分支 {autoBranch}
                        <ExternalLink className="size-3" />
                      </a>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <code className="rounded bg-secondary px-2 py-0.5 font-mono text-[11px]">
                          git checkout {autoBranch}
                        </code>
                        <CopyButton
                          label="复制切分支命令"
                          value={`git checkout ${autoBranch}`}
                        />
                      </div>
                    )
                  ) : null}
                  {autoMrUrl ? (
                    <a
                      className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-0.5 text-accent hover:underline"
                      href={autoMrUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      Draft MR {autoMrIid ? `!${autoMrIid}` : ''}
                      <ExternalLink className="size-3" />
                    </a>
                  ) : null}
                </div>
                {analysisResult ? (
                  <div className="space-y-1.5 rounded-md bg-secondary/20 p-2.5 text-[11px]">
                    {analysisResult.root_cause ? (
                      <div>
                        <span className="font-semibold">根因定位：</span>
                        {String(analysisResult.root_cause)}
                      </div>
                    ) : null}
                    {Array.isArray(analysisResult.affected_files) &&
                    analysisResult.affected_files.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="font-semibold">涉及文件：</span>
                        {(analysisResult.affected_files as string[]).map(
                          (file) => (
                            <Badge key={file} variant="outline">
                              {file}
                            </Badge>
                          ),
                        )}
                      </div>
                    ) : null}
                    {solutionSteps.length > 0 ? (
                      <div>
                        <span className="font-semibold">方案草稿：</span>
                        <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                          {solutionSteps.map((step) => (
                            <li key={step}>{step}</li>
                          ))}
                        </ol>
                      </div>
                    ) : analysisResult.plan || analysisResult.solution ? (
                      <div>
                        <span className="font-semibold">方案草稿：</span>
                        {String(analysisResult.plan ?? analysisResult.solution)}
                      </div>
                    ) : null}
                    {testPoints.length > 0 ? (
                      <div>
                        <span className="font-semibold">验证要点：</span>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4">
                          {testPoints.map((pt) => (
                            <li key={pt}>{pt}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : session.canEdit &&
              issueId &&
              ['analyzing', 'developing'].includes(status) ? (
              <div className="flex items-center justify-between rounded-lg border border-border p-3">
                <span className="font-semibold text-foreground">
                  方案 B AI 自动化联动
                </span>
                <Button
                  disabled={retryAutomation.isPending}
                  onClick={() => retryAutomation.mutate(issueId)}
                  size="sm"
                  variant="outline"
                >
                  立即启动 AI 分析与建分支
                </Button>
              </div>
            ) : null}

            {/* 详细描述 */}
            <div className="space-y-1.5">
              <div className="font-semibold text-foreground">详细描述</div>
              <div className="whitespace-pre-wrap rounded-lg border border-border bg-secondary/15 p-3 leading-relaxed text-foreground/90">
                {String(detail.description ?? '')}
              </div>
            </div>

            {/* 截图附件 */}
            {attachments.length > 0 ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-foreground">
                    截图附件（{attachments.length}）
                  </span>
                  <span className="text-[11px] text-muted">点击查看大图</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {attachments.map((att) => {
                    const id = Number(att.id ?? 0);
                    return id > 0 ? (
                      <FeedbackAttachmentPreview
                        attachmentId={id}
                        filename={
                          typeof att.original_name === 'string'
                            ? att.original_name
                            : typeof att.filename === 'string'
                              ? att.filename
                              : undefined
                        }
                        key={id}
                      />
                    ) : null;
                  })}
                </div>
              </div>
            ) : null}

            {/* 进展时间线 */}
            <div className="space-y-2 border-t border-border pt-3">
              <div className="font-semibold text-foreground">
                进展时间线（{events.length}）
              </div>
              {events.length === 0 ? (
                <p className="text-muted">暂无进展与讨论记录。</p>
              ) : (
                <div className="space-y-2">
                  {events.map((ev) => {
                    const eventType = String(ev.event_type ?? '');
                    return (
                      <div
                        className={`rounded-lg border px-3 py-2 ${
                          ev.actor_kind === 'ai_worker'
                            ? 'border-accent/30 bg-accent/5'
                            : 'border-border'
                        }`}
                        key={String(
                          ev.id ??
                            `${String(ev.actor_name ?? ev.author ?? '')}-${String(ev.created_at ?? '')}`,
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-foreground">
                              {EVENT_TITLES[eventType] ?? (eventType || '动态')}
                              {' · '}
                              {String(ev.actor_name ?? ev.author ?? '系统')}
                            </span>
                          </div>
                          <span>{String(ev.created_at ?? '')}</span>
                        </div>
                        {ev.content ? (
                          <p className="mt-1 whitespace-pre-wrap text-foreground">
                            {String(ev.content)}
                          </p>
                        ) : null}
                        {typeof ev.ref_url === 'string' && ev.ref_url ? (
                          <a
                            className="mt-1 inline-flex items-center gap-1 text-accent hover:underline"
                            href={ev.ref_url}
                            rel="noreferrer"
                            target="_blank"
                          >
                            {String(ev.ref_label ?? ev.ref_url)}
                            <ExternalLink className="size-3" />
                          </a>
                        ) : ev.ref_label ? (
                          <span className="mt-1 inline-block rounded bg-secondary px-1.5 py-0.5 text-[11px]">
                            {String(ev.ref_label)}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}

              <form className="flex gap-2 pt-1" onSubmit={handleCommentSubmit}>
                <Input
                  aria-label="发表评论"
                  className="h-9 text-xs"
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="补充说明、复现线索或验证反馈…"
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
