'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  RefreshCw,
  RotateCw,
  StopCircle,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import {
  FindingDescription,
  hasExpandableFindingSections,
} from '@/components/shared/finding-description';
import { RowActionsMenu } from '@/components/shared/row-actions-menu';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  IconAction,
  TableIconActions,
  TableIconButton,
} from '@/components/ui/icon-action';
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
import { legacyFetchNoStoreJson } from '@/lib/legacy-api';
import { cn } from '@/lib/utils';
import { reviewJobsKeys } from '../api/keys';
import {
  useCancelReviewJob,
  useClearJobFindingFeedback,
  useDeleteReviewJob,
  usePrepareGitlabPublications,
  useRetryGitlabPublication,
  useRetryJobNotification,
  useRetryReviewJob,
  useSaveJobFindingFeedback,
} from '../api/mutations';
import {
  reviewJobComparisonQuery,
  reviewJobDetailQuery,
  reviewJobNeighborsQuery,
  reviewJobsRepositoriesQuery,
  type TaskNeighborsQueryParams,
} from '../api/queries';
import { initialCumulativeUsageSchema } from '../schema';
import { JobAgentComparisonPanel } from './job-agent-comparison-panel';
import { type GitlabGateInfo, JobGatePanel } from './job-gate-panel';
import { JobRecoveryPanel } from './job-recovery-panel';

type JobDetailTab = 'result' | 'comparison' | 'execution' | 'history';

const TAB_HASH: Record<JobDetailTab, string> = {
  result: '#job-result',
  comparison: '#job-agent-comparison',
  execution: '#job-execution',
  history: '#job-history',
};

const HASH_TO_TAB: Record<string, JobDetailTab> = {
  '#job-result': 'result',
  '#job-agent-comparison': 'comparison',
  '#job-execution': 'execution',
  '#job-cost': 'execution',
  '#job-notifications': 'execution',
  '#job-history': 'history',
};

const BLOCKING_GATE_DECISIONS = new Set([
  'blocked_findings',
  'blocked_partial',
  'blocked_failed',
]);

const DELIVERY_LABELS: Record<string, string> = {
  pending: '待发送',
  queued: '排队中',
  sent: '已发送',
  failed: '发送失败',
  skipped: '已跳过',
};

const SEVERITY_VARIANT: Record<
  string,
  'destructive' | 'warning' | 'secondary' | 'outline'
> = {
  critical: 'destructive',
  high: 'destructive',
  medium: 'warning',
  low: 'secondary',
};

const JOB_STATUS_LABELS: Record<
  string,
  {
    label: string;
    variant: 'success' | 'warning' | 'destructive' | 'secondary';
  }
> = {
  complete: { label: '已完成', variant: 'success' },
  succeeded: { label: '已完成', variant: 'success' },
  partial: { label: '部分完成', variant: 'warning' },
  failed: { label: '失败', variant: 'destructive' },
  running: { label: '运行中', variant: 'warning' },
  queued: { label: '排队中', variant: 'secondary' },
  skipped: { label: '已跳过', variant: 'secondary' },
  cancelled: { label: '已取消', variant: 'secondary' },
};

const SEVERITY_CN_LABELS: Record<string, string> = {
  critical: '严重',
  high: '高危',
  medium: '中危',
  low: '低危',
  unclassified: '未分级',
};

const FAILURE_STAGE_LABELS: Record<string, string> = {
  configuration: '配置校验',
  git: 'Git 拉取与提交准备',
  ocr_configuration: 'OCR 模型配置',
  preflight: '固定范围预检',
  preview: '范围预览',
  review: '模型评审',
  validation: '结果校验',
};

interface JobFindingItem {
  id?: string;
  finding_id?: string;
  file?: string;
  path?: string;
  line?: number;
  start_line?: number;
  severity?: string;
  category?: string;
  title?: string;
  content?: string;
  excerpt?: string;
  message?: string;
  body?: string;
  suggestion?: string;
  code_snippet?: string;
  verdict?: string | null;
  feedback?: string | null;
  feedback_reason?: string | null;
}

function deriveGitlabProjectBase(
  mrUrl: string | null,
  commitUrl: string | null,
): string | null {
  const source = mrUrl || commitUrl;
  if (!source) return null;
  const idx = source.indexOf('/-/');
  return idx > 0 ? source.slice(0, idx) : null;
}

function formatTime(value?: unknown): string {
  if (typeof value !== 'string' || !value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString('zh-CN');
}

function triggerJsonDownload(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** 展示任务结论、双评审对比、执行费用与文件历史。 */
export function JobDetailView({ jobId }: { jobId: number }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const session = useWorkspaceSession();

  const [activeTab, setActiveTab] = useState<JobDetailTab>('result');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [feedbackFilter, setFeedbackFilter] = useState('all');
  const [handlingFilter, setHandlingFilter] = useState<
    'all' | 'pending' | 'handled'
  >('all');
  const [fileFilter, setFileFilter] = useState('');
  const [expandedFindings, setExpandedFindings] = useState<
    Record<string, boolean>
  >({});
  const [expandAllEvidence, setExpandAllEvidence] = useState(false);
  const [gateMergePrompt, setGateMergePrompt] = useState<
    'pass' | 'overridden' | null
  >(null);
  const [fpDialog, setFpDialog] = useState<{
    findingId: string;
    previousDecision?: string;
  } | null>(null);
  const [fpReason, setFpReason] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [resendOpen, setResendOpen] = useState(false);
  const [compareOtherJobId, setCompareOtherJobId] = useState('');
  const [compareCrossJob, setCompareCrossJob] = useState(false);
  const [compareBaseAttempt, setCompareBaseAttempt] = useState('1');
  const [compareTargetAttempt, setCompareTargetAttempt] = useState('1');
  const [actionError, setActionError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const syncFromHash = () => {
      const mapped = HASH_TO_TAB[window.location.hash];
      if (mapped) setActiveTab(mapped);
      else if (searchParams.has('agent_comparison')) setActiveTab('comparison');
    };
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, [searchParams]);

  function selectTab(tab: JobDetailTab, hashOverride?: string) {
    setActiveTab(tab);
    const targetHash = hashOverride ?? TAB_HASH[tab];
    if (window.location.hash !== targetHash) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}${targetHash}`,
      );
    }
    if (hashOverride) {
      window.requestAnimationFrame(() => {
        document
          .getElementById(hashOverride.slice(1))
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  const targetFindingId = searchParams.get('finding_id') ?? '';
  const reviewBack = searchParams.get('review_back') ?? '';

  const listParams = useMemo(() => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete('finding_state');
    next.delete('finding_id');
    next.delete('review_back');
    next.delete('agent_comparison');
    return next;
  }, [searchParams]);

  const backToOverview =
    reviewBack.startsWith('/') && !reviewBack.startsWith('/jobs');
  const backHref = backToOverview
    ? reviewBack
    : listParams.size
      ? `/jobs?${listParams.toString()}`
      : '/jobs';

  const neighborFilter = useMemo<TaskNeighborsQueryParams>(() => {
    const repoId = listParams.get('repository_id');
    const eventId = listParams.get('event_id');
    const status = listParams.get('status');
    const view = listParams.get('view');
    const source = listParams.get('source');
    const feedbackState = listParams.get('feedback_state');
    const commitAuthor = listParams.get('commit_author');
    return {
      ...(repoId && /^\d+$/.test(repoId)
        ? { repository_id: Number(repoId) }
        : {}),
      ...(eventId && /^\d+$/.test(eventId)
        ? { event_id: Number(eventId) }
        : {}),
      ...(status
        ? { status: status as TaskNeighborsQueryParams['status'] }
        : {}),
      ...(view ? { view: view as TaskNeighborsQueryParams['view'] } : {}),
      ...(source
        ? { source: source as TaskNeighborsQueryParams['source'] }
        : {}),
      ...(feedbackState
        ? {
            feedback_state:
              feedbackState as TaskNeighborsQueryParams['feedback_state'],
          }
        : {}),
      ...(commitAuthor ? { commit_author: commitAuthor } : {}),
    } as TaskNeighborsQueryParams;
  }, [listParams]);

  const detailQuery = useQuery(reviewJobDetailQuery(jobId));
  const neighborsQuery = useQuery(
    reviewJobNeighborsQuery(jobId, neighborFilter),
  );
  const repositoriesQuery = useQuery(reviewJobsRepositoriesQuery());

  const comparisonEnabled =
    activeTab === 'history' &&
    (compareOtherJobId.trim().length > 0 ||
      compareBaseAttempt.trim().length > 0 ||
      compareTargetAttempt.trim().length > 0);

  const comparisonQuery = useQuery({
    ...reviewJobComparisonQuery(jobId, {
      before:
        compareBaseAttempt && /^\d+$/.test(compareBaseAttempt)
          ? Number(compareBaseAttempt)
          : 1,
      after:
        compareTargetAttempt && /^\d+$/.test(compareTargetAttempt)
          ? Number(compareTargetAttempt)
          : Math.max(
              1,
              Number(
                (detailQuery.data as Record<string, unknown> | undefined)
                  ?.attempts ?? 1,
              ),
            ),
      ...(compareOtherJobId && /^\d+$/.test(compareOtherJobId)
        ? { otherJobId: Number(compareOtherJobId) }
        : {}),
    }),
    enabled: comparisonEnabled,
  });

  const retryJob = useRetryReviewJob();
  const cancelJob = useCancelReviewJob();
  const deleteJob = useDeleteReviewJob();
  const resendNotify = useRetryJobNotification();
  const preparePubs = usePrepareGitlabPublications();
  const retryPub = useRetryGitlabPublication();
  const saveFeedback = useSaveJobFindingFeedback();
  const clearFeedback = useClearJobFindingFeedback();

  const job = detailQuery.data as Record<string, unknown> | undefined;
  const status = String(job?.effective_status ?? job?.status ?? 'unknown');
  const rawStatus = String(job?.status ?? 'unknown');
  const attempts = Number(job?.attempts ?? 1);
  const repositoryId =
    typeof job?.repository_id === 'number' ? job.repository_id : undefined;
  const repoName =
    (typeof job?.repository_name === 'string' && job.repository_name) ||
    repositoriesQuery.data?.find((r) => r.id === repositoryId)?.name ||
    '';

  const resultObj = (job?.result ?? {}) as Record<string, unknown>;
  const effectiveDoc = (job?.effective_document ?? null) as {
    findings?: JobFindingItem[];
    version?: {
      source_attempt?: number;
      revision?: number;
    };
  } | null;
  const effectiveSourceAttempt = Number(
    effectiveDoc?.version?.source_attempt ?? attempts,
  );
  const effectiveRevision = Number(effectiveDoc?.version?.revision ?? 0);
  const rawComments = Array.isArray(resultObj.comments)
    ? (resultObj.comments as JobFindingItem[])
    : [];
  const findings = effectiveDoc?.findings ?? rawComments;
  const feedbackMap = (job?.feedback ?? {}) as Record<string, string>;
  const feedbackReasonsMap = (job?.feedback_reasons ?? {}) as Record<
    string,
    string
  >;
  const gate = (job?.gitlab_gate ?? null) as GitlabGateInfo | null;
  const delivery = (job?.delivery ?? null) as Record<string, unknown> | null;
  const deliveryStatus = String(delivery?.status ?? '未创建');
  const deliveryLabel = DELIVERY_LABELS[deliveryStatus] ?? deliveryStatus;
  const timing = (job?.timing ?? null) as Record<string, unknown> | null;
  const preview = (resultObj.preview ?? null) as {
    reviewable_count?: number;
    excluded_count?: number;
    files?: Array<{
      path: string;
      will_review?: boolean;
      exclude_reason?: string;
    }>;
  } | null;
  const rawPublications = job?.publications ?? job?.gitlab_publications;
  const publications = Array.isArray(rawPublications)
    ? (rawPublications as Array<Record<string, unknown>>)
    : [];
  const eventLinks = Array.isArray(job?.event_links)
    ? (job.event_links as Array<Record<string, unknown>>)
    : [];
  const attemptRecords = Array.isArray(job?.attempt_history)
    ? (job.attempt_history as Array<Record<string, unknown>>)
    : Array.isArray(job?.attempt_records)
      ? (job.attempt_records as Array<Record<string, unknown>>)
      : [];

  const changedFileStats = useMemo(() => {
    const map = new Map<string, { added?: number; deleted?: number }>();
    const rawList: unknown[] = (() => {
      if (!job?.changed_files) return [];
      if (Array.isArray(job.changed_files)) return job.changed_files;
      if (typeof job.changed_files === 'string') {
        try {
          const parsed = JSON.parse(job.changed_files) as unknown;
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      }
      return [];
    })();
    for (const item of rawList) {
      if (typeof item === 'string' && item) {
        map.set(item, {});
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        if (typeof rec.path === 'string' && rec.path) {
          map.set(rec.path, {
            ...(typeof rec.added === 'number' ? { added: rec.added } : {}),
            ...(typeof rec.deleted === 'number'
              ? { deleted: rec.deleted }
              : {}),
          });
        }
      }
    }
    return map;
  }, [job?.changed_files]);

  const mergedChangedFiles = useMemo(() => {
    const previewFiles = preview?.files ?? [];
    const paths = Array.from(
      new Set([
        ...Array.from(changedFileStats.keys()),
        ...previewFiles.map((f) => f.path).filter(Boolean),
      ]),
    );
    return paths.map((path) => ({
      path,
      stats: changedFileStats.get(path),
      scope: previewFiles.find((f) => f.path === path),
    }));
  }, [changedFileStats, preview?.files]);

  const changedFiles = useMemo(
    () => mergedChangedFiles.map((f) => f.path),
    [mergedChangedFiles],
  );

  const filteredFindings = useMemo(() => {
    return findings
      .map((item, index) => {
        const findingId =
          item.finding_id ??
          item.id ??
          `j${jobId}:a${effectiveSourceAttempt}:c${index}`;
        const line = item.start_line ?? item.line;
        const bodyText =
          item.content ?? item.message ?? item.body ?? item.excerpt ?? null;
        const currentFeedback =
          item.verdict ?? item.feedback ?? feedbackMap[String(index)] ?? null;
        const currentReason =
          item.feedback_reason ?? feedbackReasonsMap[String(index)] ?? null;
        return {
          ...item,
          line,
          bodyText,
          index,
          findingId,
          currentFeedback,
          currentReason,
        };
      })
      .filter((item) => {
        if (
          severityFilter !== 'all' &&
          (item.severity ?? '').toLowerCase() !== severityFilter
        ) {
          return false;
        }
        if (feedbackFilter === 'pending' && item.currentFeedback) return false;
        if (
          feedbackFilter !== 'all' &&
          feedbackFilter !== 'pending' &&
          item.currentFeedback !== feedbackFilter
        ) {
          return false;
        }
        if (handlingFilter === 'pending' && item.currentFeedback) return false;
        if (handlingFilter === 'handled' && !item.currentFeedback) return false;
        const pathText = (item.file ?? item.path ?? '').toLowerCase();
        if (
          fileFilter.trim() &&
          !pathText.includes(fileFilter.trim().toLowerCase())
        ) {
          return false;
        }
        return true;
      });
  }, [
    effectiveSourceAttempt,
    feedbackFilter,
    feedbackMap,
    feedbackReasonsMap,
    fileFilter,
    findings,
    handlingFilter,
    jobId,
    severityFilter,
  ]);

  const highlightedFindingMatched =
    Boolean(targetFindingId) &&
    findings.some((item, index) => {
      const id =
        item.finding_id ??
        item.id ??
        `j${jobId}:a${effectiveSourceAttempt}:c${index}`;
      return id === targetFindingId;
    });

  useEffect(() => {
    if (
      !targetFindingId ||
      !highlightedFindingMatched ||
      activeTab !== 'result'
    )
      return;
    const node = document.getElementById(`finding-${targetFindingId}`);
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeTab, highlightedFindingMatched, targetFindingId]);

  async function checkGateTransition(previousDecision: string | undefined) {
    if (!previousDecision || !BLOCKING_GATE_DECISIONS.has(previousDecision)) {
      return;
    }
    const latest = (await queryClient.fetchQuery(
      reviewJobDetailQuery(jobId),
    )) as Record<string, unknown>;
    const latestGate = latest.gitlab_gate as GitlabGateInfo | undefined;
    const nextDecision = latestGate?.decision;
    if (
      latest.mr_url &&
      !latest.superseded &&
      latest.mr_state !== 'merged' &&
      (nextDecision === 'pass' || nextDecision === 'overridden')
    ) {
      setGateMergePrompt(nextDecision);
    }
  }

  async function handleDownloadReport(attempt?: number) {
    setDownloading(true);
    setActionError(null);
    try {
      const qs = attempt ? `?attempt=${attempt}` : '';
      const payload = await legacyFetchNoStoreJson(
        `/api/jobs/${jobId}/report${qs}`,
      );
      triggerJsonDownload(
        `review-job-${jobId}${attempt ? `-attempt-${attempt}` : ''}.json`,
        payload,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '下载脱敏报告失败');
    } finally {
      setDownloading(false);
    }
  }

  async function handleFeedbackChoice(
    findingId: string,
    currentVerdict: string | null,
    nextVerdict: 'helpful' | 'false_positive' | 'ignored',
  ) {
    setActionError(null);
    const previousDecision = gate?.decision ?? undefined;
    if (currentVerdict === nextVerdict) {
      try {
        await clearFeedback.mutateAsync({
          jobId,
          findingId,
          sourceAttempt: effectiveSourceAttempt,
          revision: effectiveRevision,
        });
        await checkGateTransition(previousDecision);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : '清除反馈失败');
      }
      return;
    }

    if (nextVerdict === 'false_positive') {
      setFpReason('');
      setFpDialog({ findingId, previousDecision });
      return;
    }

    try {
      await saveFeedback.mutateAsync({
        jobId,
        findingId,
        body: {
          verdict: nextVerdict,
          source_attempt: effectiveSourceAttempt,
          revision: effectiveRevision,
        },
      });
      await checkGateTransition(previousDecision);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '保存反馈失败');
    }
  }

  async function submitFalsePositive() {
    if (!fpDialog) return;
    const trimmed = fpReason.trim();
    if (trimmed.length < 2) {
      setActionError('误报理由至少填写 2 个字符');
      return;
    }
    setActionError(null);
    try {
      await saveFeedback.mutateAsync({
        jobId,
        findingId: fpDialog.findingId,
        body: {
          verdict: 'false_positive',
          reason: trimmed,
          source_attempt: effectiveSourceAttempt,
          revision: effectiveRevision,
        },
      });
      const prev = fpDialog.previousDecision;
      setFpDialog(null);
      setFpReason('');
      await checkGateTransition(prev);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '提交误报反馈失败');
    }
  }

  async function handleDeleteJob() {
    setActionError(null);
    const expectedStatus = (
      ['complete', 'partial', 'failed', 'skipped', 'cancelled'].includes(
        rawStatus,
      )
        ? rawStatus
        : 'complete'
    ) as 'complete' | 'partial' | 'failed' | 'skipped' | 'cancelled';
    try {
      await deleteJob.mutateAsync({
        jobId,
        body: {
          expected_status: expectedStatus,
          expected_attempts: attempts,
          expected_finished_at:
            typeof job?.finished_at === 'string' ? job.finished_at : null,
        },
      });
      router.push(backHref);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '删除任务失败');
    }
  }

  const neighbors = neighborsQuery.data;
  const listSearchSuffix = listParams.size ? `?${listParams.toString()}` : '';
  const isTerminal = [
    'complete',
    'partial',
    'failed',
    'skipped',
    'cancelled',
  ].includes(rawStatus);
  const isActive = rawStatus === 'queued' || rawStatus === 'running';
  const mrUrl = typeof job?.mr_url === 'string' ? job.mr_url : null;
  const commitUrl = typeof job?.commit_url === 'string' ? job.commit_url : null;
  const projectBaseUrl = deriveGitlabProjectBase(mrUrl, commitUrl);
  const commitSha =
    typeof job?.commit_sha === 'string' && job.commit_sha
      ? job.commit_sha
      : null;
  const statusMeta = JOB_STATUS_LABELS[status.toLowerCase()] ?? {
    label: status,
    variant: 'secondary' as const,
  };
  const manifestObj = (resultObj.manifest ?? null) as Record<
    string,
    unknown
  > | null;
  const coverageObj = (manifestObj?.coverage ?? null) as Record<
    string,
    unknown
  > | null;
  const coverageFailedCount = Array.isArray(coverageObj?.failed)
    ? coverageObj.failed.length
    : 0;
  const coverageCompletedCount =
    (Array.isArray(coverageObj?.completed) ? coverageObj.completed.length : 0) +
    (Array.isArray(coverageObj?.reused) ? coverageObj.reused.length : 0);
  const coverageSelectedCount = Array.isArray(coverageObj?.selected)
    ? coverageObj.selected.length
    : 0;
  const executionDotTone: 'danger' | 'warning' | null =
    delivery?.status === 'failed'
      ? 'danger'
      : rawStatus === 'failed' ||
          rawStatus === 'partial' ||
          job?.active_recovery_id != null ||
          coverageFailedCount > 0
        ? 'warning'
        : null;
  const highestFindingSeverity = (() => {
    const order = ['critical', 'high', 'medium', 'low'];
    for (const level of order) {
      if (findings.some((f) => (f.severity ?? '').toLowerCase() === level)) {
        return level;
      }
    }
    return null;
  })();
  const usageObj = (resultObj.usage ??
    manifestObj?.usage ??
    job?.usage ??
    null) as Record<string, unknown> | null;
  const { data: initialUsage } = initialCumulativeUsageSchema.safeParse(
    job?.initial_cumulative_usage,
  );
  const estimatedCost = (initialUsage?.known_costs ?? [])
    .map(({ currency, total }) => {
      const amount = Number(total);
      if (!Number.isFinite(amount)) return null;
      const symbol = currency === 'CNY' ? '¥' : '$';
      if (amount > 0 && amount < 0.000001) return `<${symbol}0.000001`;
      return `${symbol}${amount.toLocaleString('zh-CN', {
        minimumFractionDigits: 4,
        maximumFractionDigits: 6,
      })}`;
    })
    .filter(Boolean)
    .join(' + ');
  const knownTokens = initialUsage?.known_tokens;
  const failureAnalysis = (job?.failure_analysis ?? null) as Record<
    string,
    unknown
  > | null;
  const anyExpandable = filteredFindings.some((item) =>
    item.bodyText ? hasExpandableFindingSections(item.bodyText) : false,
  );
  const mrIidNum = typeof job?.mr_iid === 'number' ? job.mr_iid : 0;
  const showPublicationsSection =
    mrIidNum >= 1 &&
    (rawStatus === 'complete' || rawStatus === 'partial') &&
    (publications.length > 0 || session.canOperate);
  const singleEvent = eventLinks.length === 1 ? eventLinks[0] : null;

  return (
    <div className="space-y-4">
      {/* 顶部返回与上下条导航 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild size="sm" variant="ghost">
          <Link href={backHref}>
            <ArrowLeft className="mr-1.5 size-4" />
            {backToOverview ? '返回项目总览' : '返回任务列表'}
          </Link>
        </Button>

        <div className="flex items-center gap-2">
          {neighborsQuery.isError ? (
            <div className="flex items-center gap-1.5 text-xs text-danger">
              <span>相邻任务加载失败</span>
              <IconAction
                hint="重试加载相邻任务"
                icon={<RefreshCw className="size-3.5" />}
                label="重试加载相邻任务"
                onClick={() => void neighborsQuery.refetch()}
                size="sm"
              />
            </div>
          ) : null}
          {(
            [
              {
                id: neighbors?.previous_id,
                label: '上一条',
                endHint: '已到第一条',
                Icon: ChevronLeft,
              },
              {
                id: neighbors?.next_id,
                label: '下一条',
                endHint: '已到最后一条',
                Icon: ChevronRight,
              },
            ] as const
          ).map(({ id, label, endHint, Icon }) => {
            const hint = neighborsQuery.isPending
              ? '正在查找相邻任务'
              : neighborsQuery.isError
                ? '相邻任务加载失败'
                : id
                  ? `${label}任务 #${id}`
                  : endHint;
            return id ? (
              <Button asChild key={label} size="icon" variant="outline">
                <Link
                  aria-label={label}
                  href={`/jobs/${id}${listSearchSuffix}`}
                  title={hint}
                >
                  <Icon className="size-[17px]" />
                </Link>
              </Button>
            ) : (
              <span key={label} title={hint}>
                <Button
                  aria-label={label}
                  disabled
                  size="icon"
                  variant="outline"
                >
                  <Icon className="size-[17px]" />
                </Button>
              </span>
            );
          })}
        </div>
      </div>

      {/* 页头标题与操作栏 */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-5">
        <div className="space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight text-foreground">
            <span>
              任务 #{jobId}
              {repoName ? ` · ${repoName}` : ''}
            </span>
            {job ? (
              <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            ) : null}
            {job?.superseded ? (
              <Badge variant="warning">已失效版本</Badge>
            ) : null}
          </h1>
          {job ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span>
                {job.source === 'premerge'
                  ? '合并前 MR'
                  : job.source === 'push'
                    ? '目标分支 Push'
                    : '合并后 MR'}
                {mrIidNum > 0 ? ` !${mrIidNum}` : ''}
              </span>
              {job.mr_state === 'merged' ? (
                <Badge variant="success">MR 已合并</Badge>
              ) : job.mr_state === 'opened' ? (
                <Badge variant="outline">MR 未合并</Badge>
              ) : mrIidNum > 0 ? (
                <span>· MR 状态未核实</span>
              ) : null}
              {typeof job.target_branch === 'string' && job.target_branch ? (
                <span>· {job.target_branch}</span>
              ) : null}
              {commitSha ? (
                <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                  {commitSha.slice(0, 12)}
                </code>
              ) : null}
              {singleEvent?.event_id || singleEvent?.id ? (
                <span>
                  · 事件 #{String(singleEvent.event_id ?? singleEvent.id)}
                </span>
              ) : null}
              {mrUrl ? (
                <a
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                  href={mrUrl}
                  rel="noreferrer"
                  target="_blank"
                >
                  查看 MR <ExternalLink className="size-3" />
                </a>
              ) : null}
              {commitUrl ? (
                <a
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                  href={commitUrl}
                  rel="noreferrer"
                  target="_blank"
                >
                  查看提交 <ExternalLink className="size-3" />
                </a>
              ) : null}
            </div>
          ) : null}
        </div>

        {job ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              aria-label={downloading ? '下载中' : '下载脱敏报告'}
              disabled={downloading}
              onClick={() => void handleDownloadReport()}
              title={downloading ? '下载中' : '下载脱敏报告'}
              size="sm"
              variant="outline"
            >
              <Download className="size-4" />
            </Button>
            {session.canOperate && isTerminal ? (
              <>
                <Button
                  disabled={
                    resendNotify.isPending ||
                    (delivery?.status !== 'sent' &&
                      delivery?.status !== 'failed')
                  }
                  onClick={() => setResendOpen(true)}
                  size="sm"
                  variant="outline"
                >
                  重发通知
                </Button>
                <Button
                  disabled={
                    retryJob.isPending || Boolean(job.active_recovery_id)
                  }
                  onClick={() => {
                    if (
                      window.confirm(
                        `重新评审任务 #${jobId}？将再次调用模型并可能产生费用。`,
                      )
                    ) {
                      retryJob.mutate(jobId);
                    }
                  }}
                  size="sm"
                  variant="outline"
                >
                  重新评审
                </Button>
              </>
            ) : null}
            {session.canOperate && isActive ? (
              <Button
                disabled={cancelJob.isPending || Boolean(job.cancel_requested)}
                onClick={() => cancelJob.mutate(jobId)}
                size="sm"
                variant="outline"
              >
                <StopCircle className="mr-1.5 size-3.5" />
                {job.cancel_requested ? '停止中…' : '停止任务'}
              </Button>
            ) : null}
            {session.canDelete ? (
              <RowActionsMenu label="任务更多操作">
                {(close) => (
                  <span
                    title={
                      !isTerminal
                        ? '请先取消任务或等待执行结束'
                        : job.active_recovery_id
                          ? '请等待补审结束'
                          : '删除任务'
                    }
                  >
                    <Button
                      disabled={
                        !isTerminal ||
                        Boolean(job.active_recovery_id) ||
                        retryJob.isPending ||
                        resendNotify.isPending
                      }
                      onClick={() => {
                        close();
                        setDeleteOpen(true);
                      }}
                      size="sm"
                      variant="ghost"
                    >
                      <Trash2 className="size-3.5 text-danger" />
                      删除
                    </Button>
                  </span>
                )}
              </RowActionsMenu>
            ) : null}
          </div>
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

      {detailQuery.isPending ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : detailQuery.isError || !job ? (
        <Card>
          <CardContent className="space-y-2 py-8 text-center">
            <p className="text-sm text-danger">
              加载任务 #{jobId} 详情失败，请确认任务存在或会话有效。
            </p>
            <Button
              onClick={() => void detailQuery.refetch()}
              size="sm"
              variant="outline"
            >
              重试
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {typeof job.error === 'string' && job.error ? (
            <div
              className="rounded-lg border border-danger-border bg-danger-soft p-3 text-xs text-danger"
              role="alert"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium">
                  {typeof job.failure_stage === 'string'
                    ? `${rawStatus === 'running' ? '当前阶段' : '失败阶段'}：${FAILURE_STAGE_LABELS[job.failure_stage] ?? job.failure_stage}`
                    : '执行异常'}
                </div>
                {session.canEdit ? (
                  job.failure_stage === 'configuration' ||
                  job.failure_stage === 'ocr_configuration' ? (
                    <Link
                      className="font-medium text-accent-text hover:underline"
                      href="/settings?tab=model"
                    >
                      检查模型配置 →
                    </Link>
                  ) : (
                    <Link
                      className="font-medium text-accent-text hover:underline"
                      href="/repositories"
                    >
                      打开项目配置，查看接入诊断 →
                    </Link>
                  )
                ) : null}
              </div>
              <p className="mt-1">{job.error}</p>
            </div>
          ) : typeof job.failure_stage === 'string' && job.failure_stage ? (
            <p className="py-1 text-xs text-muted">
              {rawStatus === 'running' ? '当前阶段' : '失败阶段'}：
              {FAILURE_STAGE_LABELS[job.failure_stage] ?? job.failure_stage}
            </p>
          ) : null}

          {job.superseded || eventLinks.length > 1 ? (
            <details className="rounded-lg border border-border bg-surface px-4 py-2.5 text-xs">
              <summary className="flex cursor-pointer items-center gap-2 font-medium text-foreground">
                <span>版本与触发记录</span>
                {job.superseded ? (
                  <Badge variant="warning">此版本已失效</Badge>
                ) : null}
              </summary>
              {eventLinks.length > 0 ? (
                <ol className="mt-2 space-y-1 pl-4 text-muted list-decimal">
                  {eventLinks.map((ev, idx) => (
                    <li key={String(ev.id ?? ev.event_id ?? idx)}>
                      {formatTime(ev.created_at)} · {String(ev.source ?? 'mr')}{' '}
                      · {String(ev.relation ?? '触发')} · 事件 #
                      {String(ev.event_id ?? ev.id ?? idx)}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-2 text-muted">
                  当前任务已由更新的提交或重审任务替代。
                </p>
              )}
            </details>
          ) : null}

          {rawStatus === 'partial' && activeTab === 'result' ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-border bg-warning-soft px-4 py-3 text-xs text-warning">
              <div className="space-y-0.5">
                <div className="font-semibold">
                  {!effectiveDoc && coverageObj
                    ? `已覆盖 ${coverageCompletedCount} / ${coverageSelectedCount} 个文件 · ${coverageFailedCount} 个失败`
                    : '评审覆盖不完整'}
                </div>
                <p>
                  已有发现仅对应已覆盖范围，可在执行与费用页查看未覆盖文件并发起补审。
                </p>
              </div>
              <Button
                onClick={() => selectTab('execution', '#job-execution')}
                size="sm"
                variant="outline"
              >
                查看未覆盖文件
              </Button>
            </div>
          ) : null}

          {/* 4 标签页导航 */}
          <div
            aria-label="任务详情分区"
            className="sticky top-0 z-10 flex flex-nowrap gap-3 overflow-x-auto whitespace-nowrap border-b border-border bg-bg/95 backdrop-blur-xs"
            role="tablist"
          >
            {(
              [
                ['result', '结论与发现', findings.length],
                ['comparison', '双评审对比', null],
                ['execution', '执行与费用', null],
                ['history', '文件与历史', changedFiles.length || null],
              ] as const
            ).map(([key, label, count]) => {
              const isSelected = activeTab === key;
              return (
                <button
                  aria-selected={isSelected}
                  className={`border-b-2 px-2 py-2.5 text-sm font-medium transition ${
                    isSelected
                      ? 'border-accent text-accent'
                      : 'border-transparent text-muted hover:text-foreground'
                  }`}
                  key={key}
                  onClick={() => selectTab(key)}
                  role="tab"
                  type="button"
                >
                  {label}
                  {key === 'execution' && executionDotTone ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        'ml-1.5 inline-block size-2 rounded-full',
                        executionDotTone === 'danger'
                          ? 'bg-[#ff4d4f]'
                          : 'bg-[#fa8c16]',
                      )}
                      title={
                        executionDotTone === 'danger'
                          ? '存在通知发送失败'
                          : '存在执行异常或待补审项'
                      }
                    />
                  ) : null}
                  {count !== null ? (
                    <span className="ml-1.5 rounded-full border border-current px-1.5 text-xs">
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Tab 1: 结论与发现 */}
          {activeTab === 'result' ? (
            <div
              className="grid items-start gap-4 xl:grid-cols-[minmax(0,65fr)_minmax(0,35fr)]"
              id="job-result"
            >
              <div className="min-w-0 space-y-4">
                <JobGatePanel
                  canEdit={session.canEdit}
                  canResync={session.canOperate}
                  gate={gate}
                  jobId={jobId}
                  onGateOverridden={() => {
                    if (mrUrl && !job.superseded && job.mr_state !== 'merged') {
                      setGateMergePrompt('overridden');
                    }
                  }}
                />

                {job.superseded ? (
                  <div
                    className="rounded-lg border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs text-warning"
                    role="status"
                  >
                    当前任务已由更新的提交或重审任务替代，结论仅供参考。
                  </div>
                ) : null}

                {effectiveDoc?.version ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/20 px-3.5 py-2 text-xs text-muted">
                    <span>
                      当前有效结论版本：第 {effectiveSourceAttempt} 次尝试 ·
                      修订 v{effectiveRevision}
                    </span>
                    <span>覆盖发现 {findings.length} 条</span>
                  </div>
                ) : null}

                <section aria-labelledby="findings-title">
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 py-4">
                    <div className="flex items-baseline gap-2">
                      <CardTitle id="findings-title">评审发现</CardTitle>
                      <span className="text-sm text-muted">
                        {filteredFindings.length} / {findings.length} 条
                      </span>
                    </div>
                    {findings.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="处理状态筛选"
                          className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                          onChange={(e) =>
                            setHandlingFilter(
                              e.target.value as 'all' | 'pending' | 'handled',
                            )
                          }
                          value={handlingFilter}
                        >
                          <option value="all">全部状态</option>
                          <option value="pending">待反馈</option>
                          <option value="handled">已反馈</option>
                        </select>
                        <select
                          aria-label="严重级别筛选"
                          className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                          onChange={(e) => setSeverityFilter(e.target.value)}
                          value={severityFilter}
                        >
                          <option value="all">全部级别</option>
                          <option value="critical">严重</option>
                          <option value="high">高危</option>
                          <option value="medium">中危</option>
                          <option value="low">低危</option>
                        </select>
                        <select
                          aria-label="反馈状态筛选"
                          className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                          onChange={(e) => setFeedbackFilter(e.target.value)}
                          value={feedbackFilter}
                        >
                          <option value="all">全部反馈</option>
                          <option value="pending">待反馈</option>
                          <option value="helpful">已采纳</option>
                          <option value="false_positive">误报</option>
                          <option value="ignored">暂不处理</option>
                        </select>
                        <Input
                          aria-label="按文件路径筛选"
                          className="h-8 w-44 text-xs"
                          onChange={(e) => setFileFilter(e.target.value)}
                          placeholder="按文件路径过滤…"
                          value={fileFilter}
                        />
                        {anyExpandable ? (
                          <Button
                            onClick={() => {
                              const next = !expandAllEvidence;
                              setExpandAllEvidence(next);
                              const mapped: Record<string, boolean> = {};
                              for (const item of filteredFindings) {
                                mapped[item.findingId] = next;
                              }
                              setExpandedFindings(mapped);
                            }}
                            size="sm"
                            type="button"
                            variant="ghost"
                          >
                            {expandAllEvidence
                              ? '收起全部依据'
                              : '展开全部依据'}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {targetFindingId && !highlightedFindingMatched ? (
                      <p
                        className="rounded-md border border-border bg-surface-subtle px-3 py-2 text-xs text-muted"
                        role="status"
                      >
                        当前版本没有这条发现，可在历史报告中核对来源。
                      </p>
                    ) : null}
                    {filteredFindings.length === 0 ? (
                      <p className="px-4 py-6 text-xs text-muted">
                        {findings.length === 0
                          ? '评审完成，未发现问题'
                          : '当前筛选条件下无匹配发现。'}
                      </p>
                    ) : (
                      filteredFindings.map((item) => {
                        const pathStr = item.file ?? item.path ?? '未知文件';
                        const sev = (item.severity ?? 'medium').toLowerCase();
                        const isHighlighted =
                          Boolean(targetFindingId) &&
                          item.findingId === targetFindingId;
                        const blobHref =
                          projectBaseUrl && commitSha && pathStr !== '未知文件'
                            ? `${projectBaseUrl}/-/blob/${commitSha}/${pathStr}${item.line ? `#L${item.line}` : ''}`
                            : null;
                        const ruleDraftHref = `/review-rules?repository=${repositoryId ?? ''}&draft_path=${encodeURIComponent(pathStr)}&draft_rule=${encodeURIComponent(item.title ?? item.bodyText ?? '')}`;

                        return (
                          <div
                            className={cn(
                              'space-y-2 rounded-lg border border-border bg-surface p-3.5 scroll-mt-[124px]',
                              isHighlighted &&
                                'finding-highlighted outline-2 outline-accent outline-offset-2',
                            )}
                            id={`finding-${item.findingId}`}
                            key={item.findingId}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-semibold text-muted">
                                  发现 {item.index + 1}
                                </span>
                                <Badge
                                  variant={SEVERITY_VARIANT[sev] ?? 'secondary'}
                                >
                                  {SEVERITY_CN_LABELS[sev] ?? sev}
                                </Badge>
                                {item.category ? (
                                  <Badge variant="outline">
                                    {item.category}
                                  </Badge>
                                ) : null}
                                <Badge
                                  variant={
                                    item.currentFeedback ? 'success' : 'warning'
                                  }
                                >
                                  {item.currentFeedback ? '已处理' : '待处理'}
                                </Badge>
                                {blobHref ? (
                                  <a
                                    className="inline-flex items-center gap-1 font-mono text-xs text-accent hover:underline"
                                    href={blobHref}
                                    rel="noreferrer"
                                    target="_blank"
                                  >
                                    {pathStr}
                                    {item.line ? `:${item.line}` : ''}
                                    <ExternalLink className="size-3" />
                                  </a>
                                ) : (
                                  <code className="font-mono text-xs text-foreground">
                                    {pathStr}
                                    {item.line ? `:${item.line}` : ''}
                                  </code>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                {session.canFeedback
                                  ? (
                                      [
                                        ['helpful', '已采纳'],
                                        ['false_positive', '误报'],
                                        ['ignored', '暂不处理'],
                                      ] as const
                                    ).map(([verdict, label]) => {
                                      const active =
                                        item.currentFeedback === verdict;
                                      return (
                                        <Button
                                          disabled={
                                            saveFeedback.isPending ||
                                            clearFeedback.isPending
                                          }
                                          key={verdict}
                                          onClick={() =>
                                            void handleFeedbackChoice(
                                              item.findingId,
                                              item.currentFeedback,
                                              verdict,
                                            )
                                          }
                                          size="sm"
                                          variant={
                                            active ? 'default' : 'outline'
                                          }
                                        >
                                          {label}
                                        </Button>
                                      );
                                    })
                                  : null}
                                {session.canEdit &&
                                item.currentFeedback === 'false_positive' ? (
                                  <Button asChild size="sm" variant="ghost">
                                    <Link href={ruleDraftHref}>
                                      沉淀到评审规则 →
                                    </Link>
                                  </Button>
                                ) : null}
                              </div>
                            </div>

                            {item.title ? (
                              <div className="text-sm font-medium text-foreground">
                                {item.title}
                              </div>
                            ) : null}
                            {item.bodyText ? (
                              <FindingDescription
                                compact={
                                  !(
                                    expandedFindings[item.findingId] ??
                                    expandAllEvidence
                                  )
                                }
                                content={item.bodyText}
                                expandDisabled={saveFeedback.isPending}
                                onToggleExpand={() =>
                                  setExpandedFindings((prev) => ({
                                    ...prev,
                                    [item.findingId]: !(
                                      prev[item.findingId] ?? expandAllEvidence
                                    ),
                                  }))
                                }
                              />
                            ) : null}
                            {item.suggestion ? (
                              <div className="rounded-md bg-secondary/40 p-2 text-xs text-foreground">
                                <span className="font-medium">建议：</span>
                                {item.suggestion}
                              </div>
                            ) : null}
                            {item.code_snippet ? (
                              <pre className="overflow-x-auto rounded-md bg-secondary/60 p-2 font-mono text-[11px] text-foreground">
                                {item.code_snippet}
                              </pre>
                            ) : null}
                            {item.currentReason ? (
                              <div className="text-xs text-warning">
                                反馈说明：{item.currentReason}
                              </div>
                            ) : null}
                          </div>
                        );
                      })
                    )}
                  </CardContent>
                </section>

                {effectiveDoc && rawComments.length > 0 ? (
                  <details className="rounded-lg border border-border bg-surface px-4 py-3 text-xs">
                    <summary className="cursor-pointer font-medium text-foreground">
                      保留的初审发现 · {rawComments.length} 条
                    </summary>
                    <div className="mt-3 space-y-2">
                      {rawComments.map((item, idx) => (
                        <div
                          className="rounded-md border border-border bg-surface-subtle p-2.5"
                          key={`raw-${item.finding_id ?? item.id ?? idx}`}
                        >
                          <div className="font-mono text-[11px] font-medium text-foreground">
                            {item.file ?? item.path ?? '未知文件'}
                            {(item.start_line ?? item.line)
                              ? `:${item.start_line ?? item.line}`
                              : ''}
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-muted">
                            {item.content ??
                              item.message ??
                              item.body ??
                              item.title ??
                              '—'}
                          </p>
                        </div>
                      ))}
                    </div>
                  </details>
                ) : null}
              </div>
              <aside className="min-w-0 space-y-3" aria-label="任务执行与通知">
                <Card className="p-4">
                  <CardHeader className="pb-3">
                    <CardTitle>执行摘要</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-xs">
                      <dt className="text-muted">评审发现</dt>
                      <dd className="flex items-center justify-end gap-1.5 font-semibold">
                        {findings.length === 0 && rawStatus === 'queued' ? (
                          <span className="text-muted">待评审</span>
                        ) : findings.length === 0 && rawStatus === 'running' ? (
                          <span className="text-accent">评审中</span>
                        ) : (
                          <>
                            <span className="tabular-nums">
                              {findings.length} 条
                            </span>
                            {highestFindingSeverity ? (
                              <Badge
                                variant={
                                  SEVERITY_VARIANT[highestFindingSeverity] ??
                                  'secondary'
                                }
                              >
                                最高
                                {SEVERITY_CN_LABELS[highestFindingSeverity] ??
                                  highestFindingSeverity}
                              </Badge>
                            ) : null}
                          </>
                        )}
                      </dd>
                      <dt className="text-muted">提交人</dt>
                      <dd className="text-right font-semibold">
                        {String(job.commit_author || '未记录')}
                      </dd>
                      <dt className="text-muted">执行耗时</dt>
                      <dd className="flex items-center justify-end gap-1.5 font-semibold tabular-nums">
                        <span>
                          {typeof timing?.cumulative_execution_seconds ===
                          'number'
                            ? `${timing.cumulative_execution_seconds.toFixed(1)}s`
                            : '未知'}
                        </span>
                        {attempts > 1 ? (
                          <Badge variant="warning">重试 {attempts} 次</Badge>
                        ) : null}
                      </dd>
                      <dt className="text-muted">本次初审</dt>
                      <dd className="text-right font-semibold">
                        <button
                          className="text-right text-accent hover:underline tabular-nums"
                          onClick={() => selectTab('execution', '#job-cost')}
                          type="button"
                        >
                          {typeof usageObj?.total_tokens === 'number'
                            ? `${usageObj.total_tokens.toLocaleString('zh-CN')} Token${estimatedCost ? ` · 预估 ${estimatedCost}` : ''}`
                            : '用量未提供'}
                        </button>
                      </dd>
                      <dt className="text-muted">
                        {rawStatus === 'queued'
                          ? '创建时间'
                          : rawStatus === 'running'
                            ? '开始时间'
                            : '完成时间'}
                      </dt>
                      <dd className="text-right font-semibold tabular-nums">
                        {rawStatus === 'queued'
                          ? formatTime(job.created_at)
                          : rawStatus === 'running'
                            ? formatTime(job.started_at ?? job.created_at)
                            : job.finished_at
                              ? formatTime(job.finished_at)
                              : '未记录'}
                      </dd>
                    </dl>
                  </CardContent>
                </Card>
                <Card className="p-4">
                  <CardHeader className="flex flex-row items-center justify-between pb-3">
                    <CardTitle>飞书通知</CardTitle>
                    <Button
                      onClick={() =>
                        selectTab('execution', '#job-notifications')
                      }
                      size="sm"
                      variant="link"
                    >
                      查看投递
                    </Button>
                  </CardHeader>
                  <CardContent className="flex items-center gap-2 text-xs">
                    <Badge
                      variant={
                        delivery?.status === 'failed'
                          ? 'destructive'
                          : delivery?.status === 'sent'
                            ? 'success'
                            : 'secondary'
                      }
                    >
                      {deliveryLabel}
                    </Badge>
                    <span className="text-muted">
                      尝试 {String(delivery?.attempts ?? 0)} 次
                    </span>
                  </CardContent>
                </Card>
              </aside>
            </div>
          ) : null}

          {/* Tab 2: 双评审对比 */}
          {activeTab === 'comparison' ? (
            <JobAgentComparisonPanel
              canManagePilot={session.canEdit}
              canOperate={session.canOperate}
              jobId={jobId}
              onViewResult={() => selectTab('result')}
            />
          ) : null}

          {/* Tab 3: 执行与费用 */}
          {activeTab === 'execution' ? (
            <div className="space-y-4" id="job-execution">
              <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
                <div className="space-y-3">
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm">初审覆盖情况</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2.5 text-xs">
                      {preview &&
                      typeof preview.reviewable_count === 'number' ? (
                        <p className="text-muted">
                          范围预览：{preview.reviewable_count} 个可审查文件
                          {typeof preview.excluded_count === 'number' &&
                          preview.excluded_count > 0
                            ? ` · 排除 ${preview.excluded_count} 个`
                            : ''}
                        </p>
                      ) : null}
                      {coverageObj ? (
                        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                          <div className="rounded border border-border px-2.5 py-2">
                            <div className="text-[11px] text-muted">
                              选中文件
                            </div>
                            <div className="mt-0.5 font-semibold text-foreground tabular-nums">
                              {coverageSelectedCount}
                            </div>
                          </div>
                          <div className="rounded border border-border px-2.5 py-2">
                            <div className="text-[11px] text-muted">
                              完成 / 复用
                            </div>
                            <div className="mt-0.5 font-semibold text-success tabular-nums">
                              {coverageCompletedCount}
                            </div>
                          </div>
                          <div className="rounded border border-border px-2.5 py-2">
                            <div className="text-[11px] text-muted">失败</div>
                            <div className="mt-0.5 font-semibold text-danger tabular-nums">
                              {coverageFailedCount}
                            </div>
                          </div>
                          <div className="rounded border border-border px-2.5 py-2">
                            <div className="text-[11px] text-muted">豁免</div>
                            <div className="mt-0.5 font-semibold text-muted tabular-nums">
                              {Array.isArray(coverageObj.waived)
                                ? coverageObj.waived.length
                                : 0}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <p className="text-muted">尚无 OCR 覆盖结果</p>
                      )}
                    </CardContent>
                  </Card>
                  <JobRecoveryPanel
                    activeRecoveryId={
                      typeof job.active_recovery_id === 'number'
                        ? job.active_recovery_id
                        : null
                    }
                    canEdit={session.canEdit}
                    canOperate={session.canOperate}
                    coverage={coverageObj}
                    isPartial={rawStatus === 'partial'}
                    jobId={jobId}
                    sourceAttempt={attempts}
                  />

                  {failureAnalysis ? (
                    <details className="rounded-md border border-border bg-secondary/35">
                      <summary className="cursor-pointer px-4 py-2.5 text-sm">
                        初审失败诊断
                      </summary>
                      <div className="space-y-1.5 px-4 pb-3 text-xs">
                        {failureAnalysis.summary ? (
                          <p className="font-medium">
                            {String(failureAnalysis.summary)}
                          </p>
                        ) : null}
                        {failureAnalysis.suggestion ? (
                          <p className="text-muted">
                            处置建议：{String(failureAnalysis.suggestion)}
                          </p>
                        ) : null}
                      </div>
                    </details>
                  ) : null}
                </div>
                <div className="space-y-3">
                  <Card id="job-cost" className="rounded-lg p-5">
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base">
                        初审用量与费用
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3 text-xs">
                      <dl className="space-y-2">
                        {[
                          [
                            '输入 Token',
                            knownTokens?.input_tokens ?? usageObj?.input_tokens,
                          ],
                          [
                            '输出 Token',
                            knownTokens?.output_tokens ??
                              usageObj?.output_tokens,
                          ],
                          [
                            '合计 Token',
                            knownTokens?.total_tokens ?? usageObj?.total_tokens,
                          ],
                        ].map(([label, value]) => (
                          <div
                            className="flex items-center justify-between gap-3"
                            key={String(label)}
                          >
                            <dt className="text-muted">{String(label)}</dt>
                            <dd className="text-sm font-bold tabular-nums">
                              {typeof value === 'number'
                                ? value.toLocaleString('zh-CN')
                                : '—'}
                            </dd>
                          </div>
                        ))}
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-muted">预估费用</dt>
                          <dd className="text-xl font-bold tabular-nums">
                            {estimatedCost ||
                              String(
                                usageObj?.cost_display ??
                                  usageObj?.estimated_cost ??
                                  '—',
                              )}
                          </dd>
                        </div>
                      </dl>
                      {initialUsage && !initialUsage.cost_complete ? (
                        <p className="text-muted">部分初审尝试费用未知。</p>
                      ) : estimatedCost ? (
                        <p className="text-muted">
                          按本次评审开始时的输入、输出单价估算，实际账单可能含缓存、阶梯价或其他计费项。
                        </p>
                      ) : null}
                    </CardContent>
                  </Card>
                  <Card id="job-notifications">
                    <CardHeader>
                      <CardTitle className="text-sm">飞书通知投递</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={
                            delivery?.status === 'sent'
                              ? 'success'
                              : delivery?.status === 'failed'
                                ? 'destructive'
                                : 'secondary'
                          }
                        >
                          {deliveryLabel}
                        </Badge>
                        <span className="text-muted">
                          尝试 {String(delivery?.attempts ?? 0)} 次
                        </span>
                        {delivery?.sent_at ? (
                          <span className="text-muted">
                            {formatTime(delivery.sent_at)}
                          </span>
                        ) : null}
                      </div>
                      {delivery?.error ? (
                        <p className="text-danger">{String(delivery.error)}</p>
                      ) : null}
                    </CardContent>
                  </Card>

                  <details className="rounded-md border border-border bg-secondary/35">
                    <summary className="cursor-pointer px-4 py-2.5 text-sm">
                      耗时、范围与逐次执行
                    </summary>
                    <div className="space-y-3 p-2">
                      {/* 执行耗时与用量总览（6 项网格） */}
                      <Card>
                        <CardHeader className="pb-2">
                          <CardTitle className="text-sm">
                            执行事实与阶段耗时
                          </CardTitle>
                        </CardHeader>
                        <CardContent className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3">
                          <div className="rounded-lg border border-border px-3 py-2">
                            <div className="text-[11px] text-muted">
                              首次排队
                            </div>
                            <div className="mt-0.5 font-semibold text-foreground">
                              {typeof timing?.first_queue_seconds === 'number'
                                ? `${timing.first_queue_seconds.toFixed(1)}s`
                                : '—'}
                            </div>
                          </div>
                          <div className="rounded-lg border border-border px-3 py-2">
                            <div className="text-[11px] text-muted">
                              本次执行
                            </div>
                            <div className="mt-0.5 font-semibold text-foreground">
                              {typeof timing?.execution_seconds === 'number'
                                ? `${timing.execution_seconds.toFixed(1)}s`
                                : '—'}
                            </div>
                          </div>
                          <div className="rounded-lg border border-border px-3 py-2">
                            <div className="text-[11px] text-muted">
                              累计执行
                            </div>
                            <div className="mt-0.5 font-semibold text-foreground">
                              {typeof timing?.cumulative_execution_seconds ===
                              'number'
                                ? `${timing.cumulative_execution_seconds.toFixed(1)}s`
                                : '—'}
                            </div>
                          </div>
                          <div className="rounded-lg border border-border px-3 py-2">
                            <div className="text-[11px] text-muted">
                              端到端耗时
                            </div>
                            <div className="mt-0.5 font-semibold text-foreground">
                              {typeof timing?.total_elapsed_seconds === 'number'
                                ? `${timing.total_elapsed_seconds.toFixed(1)}s`
                                : '—'}
                            </div>
                          </div>
                          <div className="rounded-lg border border-border px-3 py-2">
                            <div className="text-[11px] text-muted">
                              总尝试次数
                            </div>
                            <div className="mt-0.5 font-semibold text-foreground">
                              {attempts} 次
                            </div>
                          </div>
                          <div className="rounded-lg border border-border px-3 py-2">
                            <div className="text-[11px] text-muted">
                              执行状态
                            </div>
                            <div className="mt-0.5 font-semibold text-foreground">
                              {statusMeta.label}
                            </div>
                          </div>
                        </CardContent>
                      </Card>

                      <Card>
                        <CardHeader>
                          <CardTitle className="text-sm">
                            执行尝试时间线
                          </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-2 text-xs">
                          {attemptRecords.length === 0 ? (
                            <p className="text-muted">
                              当前共执行 {attempts} 次尝试。
                            </p>
                          ) : (
                            attemptRecords.map((rec, idx) => {
                              const stageTimings =
                                rec.stage_timings &&
                                typeof rec.stage_timings === 'object'
                                  ? (rec.stage_timings as Record<
                                      string,
                                      unknown
                                    >)
                                  : null;
                              const durationSec =
                                typeof rec.duration_seconds === 'number'
                                  ? rec.duration_seconds
                                  : typeof rec.execution_seconds === 'number'
                                    ? rec.execution_seconds
                                    : null;
                              return (
                                <div
                                  className="space-y-1.5 rounded-lg border border-border px-3 py-2"
                                  key={String(rec.attempt ?? idx)}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-medium text-foreground">
                                      第 {String(rec.attempt ?? idx + 1)} 次 ·{' '}
                                      {String(rec.status ?? '—')}
                                      {durationSec !== null
                                        ? ` · ${durationSec.toFixed(1)}s`
                                        : ''}
                                    </span>
                                    <span className="text-muted">
                                      {formatTime(
                                        rec.finished_at ?? rec.started_at,
                                      )}
                                    </span>
                                  </div>
                                  {stageTimings ? (
                                    <div className="flex flex-wrap gap-2 text-[11px] text-muted">
                                      {Object.entries(stageTimings)
                                        .filter(
                                          ([, val]) => typeof val === 'number',
                                        )
                                        .map(([k, val]) => (
                                          <span key={k}>
                                            {FAILURE_STAGE_LABELS[k] ?? k}：
                                            {Number(val).toFixed(1)}s
                                          </span>
                                        ))}
                                    </div>
                                  ) : null}
                                  {typeof rec.next_retry_at === 'string' &&
                                  rec.next_retry_at ? (
                                    <p className="text-[11px] text-warning">
                                      计划重试时间：
                                      {formatTime(rec.next_retry_at)}
                                    </p>
                                  ) : null}
                                  {typeof rec.error === 'string' &&
                                  rec.error ? (
                                    <p className="text-[11px] text-danger">
                                      {rec.error}
                                    </p>
                                  ) : null}
                                </div>
                              );
                            })
                          )}
                          {typeof job.correlation_id === 'string' &&
                          job.correlation_id ? (
                            <p className="pt-1 text-muted">
                              诊断 ID：
                              <code className="font-mono">
                                {job.correlation_id}
                              </code>
                            </p>
                          ) : null}
                        </CardContent>
                      </Card>
                    </div>
                  </details>
                </div>
              </div>
              {/* GitLab 行内评论发布记录（对齐 8781 固定 5 列 + 30×30 图标重试） */}
              {showPublicationsSection ? (
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                    <CardTitle className="text-sm">
                      GitLab 行内评论发布（{publications.length}）
                    </CardTitle>
                    {session.canOperate ? (
                      <Button
                        disabled={preparePubs.isPending}
                        onClick={() => preparePubs.mutate(jobId)}
                        size="sm"
                        variant="outline"
                      >
                        {preparePubs.isPending ? '准备中…' : '重新准备发布'}
                      </Button>
                    ) : null}
                  </CardHeader>
                  <CardContent>
                    {publications.length === 0 ? (
                      <p className="text-xs text-muted">
                        暂无 GitLab 行内发布记录。
                      </p>
                    ) : (
                      <Table className="min-w-[650px] table-fixed">
                        <TableHeader>
                          <TableRow>
                            <TableHead className="w-[14%]">发现</TableHead>
                            <TableHead className="w-[14%]">尝试</TableHead>
                            <TableHead className="w-[16%]">状态</TableHead>
                            <TableHead className="w-[44%]">诊断</TableHead>
                            <TableHead className="w-[72px] text-right">
                              操作
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {publications.map((pub, idx) => {
                            const pubId = Number(pub.id ?? idx);
                            const pubStatus = String(pub.status ?? 'unknown');
                            const commentIndex =
                              typeof pub.comment_index === 'number'
                                ? pub.comment_index + 1
                                : pubId;
                            const attemptNumber = Number(
                              pub.attempt_number ?? attempts,
                            );
                            const canRetryPub =
                              session.canOperate &&
                              (pubStatus === 'failed' ||
                                pubStatus === 'skipped');
                            return (
                              <TableRow key={pubId}>
                                <TableCell className="font-mono text-xs tabular-nums">
                                  #{commentIndex}
                                </TableCell>
                                <TableCell className="text-xs text-muted tabular-nums">
                                  第 {attemptNumber} 次
                                </TableCell>
                                <TableCell>
                                  <Badge
                                    variant={
                                      pubStatus === 'sent' ||
                                      pubStatus === 'published'
                                        ? 'success'
                                        : pubStatus === 'failed'
                                          ? 'destructive'
                                          : 'secondary'
                                    }
                                  >
                                    {pubStatus === 'sent' ||
                                    pubStatus === 'published'
                                      ? '已发送'
                                      : pubStatus === 'failed'
                                        ? '发布失败'
                                        : pubStatus === 'skipped'
                                          ? '已跳过'
                                          : pubStatus === 'pending'
                                            ? '待发送'
                                            : pubStatus}
                                  </Badge>
                                </TableCell>
                                <TableCell
                                  className={cn(
                                    'truncate text-xs',
                                    pub.error ? 'text-danger' : 'text-muted',
                                  )}
                                  title={String(pub.error ?? '')}
                                >
                                  {String(pub.error || '—')}
                                </TableCell>
                                <TableCell className="text-right">
                                  {canRetryPub ? (
                                    <TableIconActions className="justify-end">
                                      <TableIconButton
                                        disabled={retryPub.isPending}
                                        hint="重试发布"
                                        icon={
                                          <RotateCw className="size-[15px]" />
                                        }
                                        label={`重试行内评论 ${pubId}`}
                                        onClick={() =>
                                          retryPub.mutate({
                                            jobId,
                                            publicationId: pubId,
                                          })
                                        }
                                      />
                                    </TableIconActions>
                                  ) : null}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    )}
                  </CardContent>
                </Card>
              ) : null}
            </div>
          ) : null}

          {/* Tab 4: 文件与历史 */}
          {activeTab === 'history' ? (
            <div className="space-y-4" id="job-history">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-sm">变更文件</CardTitle>
                  <span className="text-xs text-muted">
                    {mergedChangedFiles.length} 个文件
                  </span>
                </CardHeader>
                <CardContent>
                  {mergedChangedFiles.length === 0 ? (
                    <p className="py-4 text-center text-xs text-muted">
                      尚无变更文件记录。
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>文件</TableHead>
                            <TableHead className="w-24">新增</TableHead>
                            <TableHead className="w-24">删除</TableHead>
                            <TableHead className="w-44">评审范围</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {mergedChangedFiles.map((item) => (
                            <TableRow key={item.path}>
                              <TableCell className="break-all font-mono text-xs text-foreground">
                                {item.path}
                              </TableCell>
                              <TableCell className="font-mono text-xs">
                                {item.stats?.added != null ? (
                                  <span className="text-success">
                                    +{item.stats.added}
                                  </span>
                                ) : (
                                  <span className="text-muted">未知</span>
                                )}
                              </TableCell>
                              <TableCell className="font-mono text-xs">
                                {item.stats?.deleted != null ? (
                                  <span className="text-danger">
                                    -{item.stats.deleted}
                                  </span>
                                ) : (
                                  <span className="text-muted">未知</span>
                                )}
                              </TableCell>
                              <TableCell className="text-xs">
                                {item.scope ? (
                                  <div className="space-y-0.5">
                                    <Badge
                                      variant={
                                        item.scope.will_review
                                          ? 'success'
                                          : 'warning'
                                      }
                                    >
                                      {item.scope.will_review ? '纳入' : '排除'}
                                    </Badge>
                                    {!item.scope.will_review &&
                                    item.scope.exclude_reason ? (
                                      <div className="text-[11px] text-muted">
                                        {item.scope.exclude_reason}
                                      </div>
                                    ) : null}
                                  </div>
                                ) : (
                                  <Badge variant="secondary">未记录</Badge>
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
                  <CardTitle className="text-sm">历史报告与对比</CardTitle>
                  <Button
                    onClick={() => {
                      setCompareCrossJob((v) => !v);
                      setCompareOtherJobId('');
                    }}
                    size="sm"
                    type="button"
                    variant="link"
                  >
                    {compareCrossJob ? '收起跨任务对比' : '跨任务对比'}
                  </Button>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="space-y-1">
                      <label
                        className="block text-[11px] text-muted"
                        htmlFor="compare-base-attempt"
                      >
                        基准尝试
                      </label>
                      <select
                        className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                        id="compare-base-attempt"
                        onChange={(e) => setCompareBaseAttempt(e.target.value)}
                        value={compareBaseAttempt}
                      >
                        {Array.from(
                          { length: Math.max(1, attempts) },
                          (_item, offset) => offset + 1,
                        ).map((no) => (
                          <option key={`base-${no}`} value={String(no)}>
                            第 {no} 次尝试
                          </option>
                        ))}
                      </select>
                    </div>

                    <Button
                      aria-label="下载历史报告"
                      onClick={() =>
                        void handleDownloadReport(
                          Number(compareBaseAttempt) || 1,
                        )
                      }
                      size="sm"
                      title="下载此次报告与配置快照"
                      type="button"
                      variant="outline"
                    >
                      <Download className="mr-1 size-3.5" />
                      下载第 {compareBaseAttempt} 次报告
                    </Button>

                    {compareCrossJob ? (
                      <div className="space-y-1">
                        <label
                          className="block text-[11px] text-muted"
                          htmlFor="compare-other-job"
                        >
                          对比任务 ID
                        </label>
                        <Input
                          className="h-8 w-28 text-xs"
                          id="compare-other-job"
                          min={1}
                          onChange={(e) => setCompareOtherJobId(e.target.value)}
                          placeholder={String(jobId)}
                          type="number"
                          value={compareOtherJobId}
                        />
                      </div>
                    ) : null}

                    <div className="space-y-1">
                      <label
                        className="block text-[11px] text-muted"
                        htmlFor="compare-target-attempt"
                      >
                        对比尝试
                      </label>
                      {compareCrossJob && compareOtherJobId ? (
                        <Input
                          className="h-8 w-24 text-xs"
                          id="compare-target-attempt"
                          min={1}
                          onChange={(e) =>
                            setCompareTargetAttempt(e.target.value)
                          }
                          type="number"
                          value={compareTargetAttempt}
                        />
                      ) : (
                        <select
                          className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                          id="compare-target-attempt"
                          onChange={(e) =>
                            setCompareTargetAttempt(e.target.value)
                          }
                          value={compareTargetAttempt}
                        >
                          {Array.from(
                            { length: Math.max(1, attempts) },
                            (_item, offset) => offset + 1,
                          ).map((no) => (
                            <option key={`target-${no}`} value={String(no)}>
                              第 {no} 次尝试
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <Button
                      disabled={comparisonQuery.isFetching}
                      onClick={() => void comparisonQuery.refetch()}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      {comparisonQuery.isFetching ? '比较中…' : '比较结果'}
                    </Button>
                  </div>

                  {comparisonQuery.data
                    ? (() => {
                        const cmp = comparisonQuery.data as Record<
                          string,
                          unknown
                        >;
                        const added = Array.isArray(cmp.added)
                          ? (cmp.added as Array<Record<string, unknown>>)
                          : [];
                        const removed = Array.isArray(cmp.removed)
                          ? (cmp.removed as Array<Record<string, unknown>>)
                          : [];
                        const unchangedCount = Number(cmp.unchanged_count ?? 0);
                        return (
                          <div
                            aria-live="polite"
                            className="space-y-3 border-t border-border pt-3"
                          >
                            <div className="flex flex-wrap gap-3">
                              <span className="rounded-md bg-success/10 px-2.5 py-1 text-success">
                                新增 <strong>{added.length}</strong>
                              </span>
                              <span className="rounded-md bg-warning/10 px-2.5 py-1 text-warning">
                                不再出现 <strong>{removed.length}</strong>
                              </span>
                              <span className="rounded-md bg-secondary px-2.5 py-1 text-foreground">
                                保留 <strong>{unchangedCount}</strong>
                              </span>
                            </div>

                            {[
                              { label: '新增发现', items: added },
                              { label: '不再出现', items: removed },
                            ].map((group) =>
                              group.items.length > 0 ? (
                                <div className="space-y-2" key={group.label}>
                                  <h3 className="font-semibold text-foreground">
                                    {group.label}（{group.items.length}）
                                  </h3>
                                  {group.items.map((comment) => {
                                    const itemKey = `${group.label}-${String(comment.path ?? '')}-${String(comment.start_line ?? '')}-${String(comment.content ?? comment.message ?? comment.title ?? '').slice(0, 48)}`;
                                    return (
                                      <div
                                        className="space-y-1 rounded-lg border border-border bg-secondary/15 p-2.5"
                                        key={itemKey}
                                      >
                                        <code className="block font-mono text-[11px] font-medium text-foreground">
                                          {String(comment.path ?? '未知文件')}
                                          {comment.start_line
                                            ? `:${String(comment.start_line)}`
                                            : ''}
                                        </code>
                                        <p className="whitespace-pre-wrap text-foreground/90">
                                          {String(
                                            comment.content ??
                                              comment.message ??
                                              comment.title ??
                                              '—',
                                          )}
                                        </p>
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : null,
                            )}

                            {added.length === 0 && removed.length === 0 ? (
                              <p className="text-muted">
                                两次尝试的评审发现完全一致。
                              </p>
                            ) : null}
                          </div>
                        );
                      })()
                    : null}
                </CardContent>
              </Card>
            </div>
          ) : null}
        </>
      )}

      {/* 误报理由弹窗（支持 Cmd/Ctrl+Enter 提交） */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setFpDialog(null);
        }}
        open={Boolean(fpDialog)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>标记为误报</DialogTitle>
            <DialogDescription>
              请说明误报原因（至少 2 个字符），系统将同步沉淀到质量统计，按
              Cmd/Ctrl + Enter 可快捷提交。
            </DialogDescription>
          </DialogHeader>
          <textarea
            aria-label="误报原因"
            className="min-h-24 w-full rounded-lg border border-input bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
            onChange={(e) => setFpReason(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void submitFalsePositive();
              }
            }}
            placeholder="例如：该处已有上游鉴权中间件拦截，不存在越权风险"
            value={fpReason}
          />
          <DialogFooter>
            <Button
              onClick={() => setFpDialog(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={saveFeedback.isPending || fpReason.trim().length < 2}
              onClick={() => void submitFalsePositive()}
              type="button"
            >
              {saveFeedback.isPending ? '提交中…' : '确认标记误报'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 门禁阻断解除 → 跳转 GitLab 合并提示弹窗 */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setGateMergePrompt(null);
        }}
        open={Boolean(gateMergePrompt && mrUrl)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {gateMergePrompt === 'overridden'
                ? '已强制放行 MR 门禁'
                : 'MR 门禁已放行'}
            </DialogTitle>
            <DialogDescription>
              {gateMergePrompt === 'overridden'
                ? '当前提交已人工放行，门禁状态正在同步至 GitLab，确定新开页面前往 GitLab 合并页吗？'
                : '当前提交的阻断项已全部处理完成，门禁状态正在同步至 GitLab，确定新开页面前往 GitLab 合并页吗？'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setGateMergePrompt(null)}
              type="button"
              variant="outline"
            >
              留在当前页
            </Button>
            <Button
              onClick={() => {
                if (mrUrl) {
                  window.open(mrUrl, '_blank', 'noopener,noreferrer');
                }
                setGateMergePrompt(null);
                void queryClient.invalidateQueries({
                  queryKey: reviewJobsKeys.detail(jobId),
                });
              }}
              type="button"
            >
              前往 GitLab 合并
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 重发飞书通知确认弹窗 */}
      <Dialog onOpenChange={setResendOpen} open={resendOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重发任务 #{jobId} 的飞书通知？</DialogTitle>
            <DialogDescription>
              项目：{repoName || `#${repositoryId ?? '-'}`}
              。通知会投递到该任务对应的飞书配置。已发送的消息可能重复出现。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setResendOpen(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={resendNotify.isPending}
              onClick={() => {
                resendNotify.mutate(jobId);
                setResendOpen(false);
              }}
              type="button"
            >
              确认重发
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除任务确认弹窗 */}
      <Dialog onOpenChange={setDeleteOpen} open={deleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认删除任务 #{jobId}</DialogTitle>
            <DialogDescription>
              删除后该任务的结论、发现及报告将被永久移除，并返回任务列表。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setDeleteOpen(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={deleteJob.isPending}
              onClick={() => void handleDeleteJob()}
              type="button"
              variant="destructive"
            >
              {deleteJob.isPending ? '删除中…' : '确认删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
