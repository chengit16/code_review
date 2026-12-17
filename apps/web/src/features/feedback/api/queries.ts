import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  effectivenessApiReviewEffectivenessGet,
  listIssuesApiFeedbackGet,
  listTargetsApiFeedbackTargetsGet,
  readIssueApiFeedbackIssueIdGet,
  reviewFeedbackSummaryApiReviewFeedbackSummaryGet,
} from '@/lib/legacy-api-client';
import {
  feedbackListResponseSchema,
  feedbackSummaryListSchema,
} from '../schema';
import { type FeedbackFilterKey, feedbackKeys } from './keys';

export const DEFAULT_FEEDBACK_FILTER: FeedbackFilterKey = {
  status: '',
  priority: '',
  kind: '',
  module: '',
  targetScope: '',
  repositoryId: '',
  q: '',
  mine: false,
  page: 1,
  pageSize: 20,
};

export const feedbackListQuery = (
  filter: FeedbackFilterKey = DEFAULT_FEEDBACK_FILTER,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: feedbackKeys.list(filter),
    queryFn: async () => {
      const { data, error } = await listIssuesApiFeedbackGet({
        client,
        query: {
          ...(filter.status ? { status: filter.status } : {}),
          ...(filter.priority ? { priority: filter.priority } : {}),
          ...(filter.kind ? { kind: filter.kind } : {}),
          ...(filter.module ? { module: filter.module } : {}),
          ...(filter.targetScope ? { target_scope: filter.targetScope } : {}),
          ...(filter.repositoryId && /^\d+$/.test(filter.repositoryId)
            ? { repository_id: Number(filter.repositoryId) }
            : {}),
          ...(filter.q.trim() ? { q: filter.q.trim() } : {}),
          ...(filter.mine ? { mine: true } : {}),
          page: filter.page,
          page_size: filter.pageSize,
        },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('优化反馈列表响应为空');
      }
      return feedbackListResponseSchema.parse(data);
    },
    retry: false,
  });

export const feedbackDetailQuery = (
  issueId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: feedbackKeys.detail(issueId),
    queryFn: async () => {
      const { data, error } = await readIssueApiFeedbackIssueIdGet({
        client,
        path: { issue_id: issueId },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('优化反馈详情响应为空');
      }
      return data as Record<string, unknown>;
    },
    refetchInterval: (state) => {
      const record = state.state.data as Record<string, unknown> | undefined;
      const run = (record?.latest_run ?? record?.automation) as
        | Record<string, unknown>
        | undefined;
      const runStatus = String(run?.status ?? '').toLowerCase();
      const stageActive = [
        run?.analysis_stage,
        run?.issue_stage,
        run?.branch_stage,
        run?.draft_code_stage,
        run?.mr_stage,
      ].some((s) => {
        const v = String(s ?? '').toLowerCase();
        return v === 'queued' || v === 'running';
      });
      return stageActive ||
        ['queued', 'running', 'analyzing', 'drafting', 'pushing'].includes(
          runStatus,
        )
        ? 3_000
        : false;
    },
    retry: false,
  });

export const feedbackTargetsQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: feedbackKeys.targets(),
    queryFn: async () => {
      const { data, error } = await listTargetsApiFeedbackTargetsGet({
        client,
      });
      if (error !== undefined || data === undefined) {
        return { platform_enabled: true, repositories: [] };
      }
      const raw: unknown = data;
      const list = Array.isArray(raw)
        ? (raw as Array<Record<string, unknown>>)
        : Array.isArray((raw as Record<string, unknown>).repositories)
          ? ((raw as Record<string, unknown>).repositories as Array<
              Record<string, unknown>
            >)
          : [];
      const repos = list
        .filter(
          (r) =>
            typeof r.id === 'number' || typeof r.repository_id === 'number',
        )
        .map((r) => ({
          id: Number(r.id ?? r.repository_id),
          name: String(
            r.name ?? r.label ?? `项目 #${String(r.id ?? r.repository_id)}`,
          ),
        }));
      return {
        platform_enabled:
          Array.isArray(raw) ||
          (raw as Record<string, unknown>).platform_enabled !== false,
        repositories: repos,
      };
    },
    staleTime: 60_000,
    retry: false,
  });

export const feedbackSummaryQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: feedbackKeys.summary(),
    queryFn: async () => {
      const { data, error } =
        await reviewFeedbackSummaryApiReviewFeedbackSummaryGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('反馈统计响应为空');
      }
      return feedbackSummaryListSchema.parse(data);
    },
    retry: false,
  });

export const effectivenessQuery = (
  days: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: feedbackKeys.effectiveness(days),
    queryFn: async () => {
      const { data, error } = await effectivenessApiReviewEffectivenessGet({
        client,
        query: { days },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('评审有效性响应为空');
      }
      return data;
    },
    retry: false,
  });
