import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  issueDetailApiReviewIssuesIssueIdGet,
  listIssuesApiReviewIssuesGet,
  listRepositoriesApiRepositoriesGet,
} from '@/lib/legacy-api-client';
import { reviewIssuesListResponseSchema } from '../schema';
import { type IssuesFilterKey, reviewIssuesKeys } from './keys';

export const reviewIssuesListQuery = (
  filter: IssuesFilterKey,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewIssuesKeys.list(filter),
    queryFn: async () => {
      const { data, error } = await listIssuesApiReviewIssuesGet({
        client,
        query: {
          ...(filter.status === 'all' ? {} : { status: filter.status }),
          ...(filter.severity === 'all' ? {} : { severity: filter.severity }),
          ...(filter.repositoryId && /^\d+$/.test(filter.repositoryId)
            ? { repository_id: Number(filter.repositoryId) }
            : {}),
          ...(filter.q.trim().length > 0 ? { q: filter.q.trim() } : {}),
          page: filter.page,
          page_size: filter.pageSize,
        },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('待跟进问题列表响应为空');
      }
      return reviewIssuesListResponseSchema.parse(data);
    },
    retry: false,
  });

export const reviewIssueDetailQuery = (
  issueId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewIssuesKeys.detail(issueId),
    queryFn: async () => {
      const { data, error } = await issueDetailApiReviewIssuesIssueIdGet({
        client,
        path: { issue_id: issueId },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('问题详情响应为空');
      }
      return data as Record<string, unknown>;
    },
    retry: false,
  });

export const reviewIssuesRepositoriesQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewIssuesKeys.repositories(),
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
