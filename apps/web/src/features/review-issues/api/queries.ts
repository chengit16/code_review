import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  issueDetailApiReviewIssuesIssueIdGet,
  listIssuesApiReviewIssuesGet,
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
          page: filter.page,
          page_size: 20,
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
      return data;
    },
    retry: false,
  });
