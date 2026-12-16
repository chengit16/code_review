import type { ReviewRunStatus } from '@ocr/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiClient, type Client } from '@/lib/api';
import {
  getAgentReview,
  getAgentReviewMetrics,
  listAgentReviews,
} from '@/lib/api-client';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import { getJobApiJobsJobIdGet } from '@/lib/legacy-api-client';
import { agentReviewKeys } from './keys';

export const agentReviewListQuery = (
  status?: ReviewRunStatus,
  client: Client = apiClient,
) =>
  queryOptions({
    queryKey: agentReviewKeys.list(status),
    queryFn: async () => {
      const { data, error } = await listAgentReviews({
        client,
        query: status === undefined ? {} : { status },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('评审任务列表响应为空');
      }
      return data;
    },
    retry: false,
  });

export const agentReviewDetailQuery = (
  id: string,
  client: Client = apiClient,
) =>
  queryOptions({
    queryKey: agentReviewKeys.detail(id),
    queryFn: async () => {
      const { data, error } = await getAgentReview({
        client,
        path: { id },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('评审任务详情响应为空');
      }
      return data;
    },
    retry: false,
  });

export const agentReviewMetricsQuery = (client: Client = apiClient) =>
  queryOptions({
    queryKey: agentReviewKeys.metrics(),
    queryFn: async () => {
      const { data, error } = await getAgentReviewMetrics({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('Mastra 指标响应为空');
      }
      return data;
    },
    retry: false,
  });

export const legacyJobDetailQuery = (
  jobId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: agentReviewKeys.legacyJob(jobId),
    queryFn: async () => {
      const { data, error } = await getJobApiJobsJobIdGet({
        client,
        path: { job_id: jobId },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('存量任务详情响应为空');
      }
      return data;
    },
    retry: false,
  });
