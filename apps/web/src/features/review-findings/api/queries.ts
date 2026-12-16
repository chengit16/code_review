import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  detailApiReviewFindingsFindingIdGet,
  listingApiReviewFindingsGet,
} from '@/lib/legacy-api-client';
import {
  reviewFindingItemSchema,
  reviewFindingListResponseSchema,
} from '../schema';
import { type FindingsFilterKey, reviewFindingsKeys } from './keys';

export const reviewFindingsListQuery = (
  filter: FindingsFilterKey,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewFindingsKeys.list(filter),
    queryFn: async () => {
      const { data, error } = await listingApiReviewFindingsGet({
        client,
        query: {
          handling: filter.handling,
          ...(filter.severity === 'all' ? {} : { severity: filter.severity }),
          ...(filter.q.trim().length === 0 ? {} : { q: filter.q.trim() }),
          page: filter.page,
          page_size: 20,
        },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('Findings 列表响应为空');
      }
      return reviewFindingListResponseSchema.parse(data);
    },
    retry: false,
  });

export const reviewFindingDetailQuery = (
  findingId: string,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewFindingsKeys.detail(findingId),
    queryFn: async () => {
      const { data, error } = await detailApiReviewFindingsFindingIdGet({
        client,
        path: { finding_id: findingId },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('Finding 详情响应为空');
      }
      return reviewFindingItemSchema.parse(data);
    },
    retry: false,
  });
