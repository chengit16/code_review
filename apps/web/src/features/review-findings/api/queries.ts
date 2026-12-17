import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  detailApiReviewFindingsFindingIdGet,
  listingApiReviewFindingsGet,
  listRepositoriesApiRepositoriesGet,
} from '@/lib/legacy-api-client';
import {
  reviewFindingItemSchema,
  reviewFindingListResponseSchema,
} from '../schema';
import { type FindingsFilterKey, reviewFindingsKeys } from './keys';

export const reviewFindingsListQuery = (
  filter: FindingsFilterKey,
  options?: { pausePolling?: boolean },
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewFindingsKeys.list(filter),
    queryFn: async () => {
      const { data, error } = await listingApiReviewFindingsGet({
        client,
        query: {
          handling: filter.handling,
          feedback: filter.feedback,
          ...(filter.severity === 'all' ? {} : { severity: filter.severity }),
          ...(filter.repositoryId && /^\d+$/.test(filter.repositoryId)
            ? { repository_id: Number(filter.repositoryId) }
            : {}),
          ...(filter.commitAuthor.trim().length > 0
            ? { commit_author: filter.commitAuthor.trim() }
            : {}),
          ...(filter.since ? { since: filter.since } : {}),
          ...(filter.until ? { until: filter.until } : {}),
          ...(filter.category ? { category: filter.category } : {}),
          ...(filter.issueId && /^\d+$/.test(filter.issueId)
            ? { issue_id: Number(filter.issueId) }
            : {}),
          ...(filter.q.trim().length === 0 ? {} : { q: filter.q.trim() }),
          page: filter.page,
          page_size: filter.pageSize,
        },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('Findings 列表响应为空');
      }
      return reviewFindingListResponseSchema.parse(data);
    },
    refetchInterval: options?.pausePolling ? false : 15_000,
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

export const reviewFindingsRepositoriesQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewFindingsKeys.repositories(),
    queryFn: async () => {
      const { data, error } = await listRepositoriesApiRepositoriesGet({
        client,
      });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data
        .filter(
          (item): item is { id: number; name: string } =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as Record<string, unknown>).id === 'number' &&
            typeof (item as Record<string, unknown>).name === 'string',
        )
        .map((item) => ({ id: item.id, name: item.name }));
    },
    staleTime: 60_000,
    retry: false,
  });
