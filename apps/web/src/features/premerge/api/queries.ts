import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  listReviewsApiPremergeReviewsGet,
  reviewDetailApiPremergeReviewsReviewIdGet,
} from '@/lib/legacy-api-client';
import { premergeReviewListSchema } from '../schema';
import { premergeKeys } from './keys';

export const premergeListQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: premergeKeys.list(),
    queryFn: async () => {
      const { data, error } = await listReviewsApiPremergeReviewsGet({
        client,
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('预合入评审列表响应为空');
      }
      return premergeReviewListSchema.parse(data);
    },
    retry: false,
  });

export const premergeDetailQuery = (
  reviewId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: premergeKeys.detail(reviewId),
    queryFn: async () => {
      const { data, error } = await reviewDetailApiPremergeReviewsReviewIdGet({
        client,
        path: { review_id: reviewId },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('预合入详情响应为空');
      }
      return data;
    },
    retry: false,
  });
