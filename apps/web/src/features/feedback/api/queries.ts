import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  effectivenessApiReviewEffectivenessGet,
  listIssuesApiFeedbackGet,
  reviewFeedbackSummaryApiReviewFeedbackSummaryGet,
} from '@/lib/legacy-api-client';
import {
  feedbackListResponseSchema,
  feedbackSummaryListSchema,
} from '../schema';
import { feedbackKeys } from './keys';

export const feedbackListQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: feedbackKeys.list(),
    queryFn: async () => {
      const { data, error } = await listIssuesApiFeedbackGet({
        client,
        query: { page: 1, page_size: 30 },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('业务反馈列表响应为空');
      }
      return feedbackListResponseSchema.parse(data);
    },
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
