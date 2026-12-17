'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  batchUpdateIssuesApiReviewIssuesBatchUpdatePost,
  type IssueBatchUpdate,
  type IssueUpdate,
  mergeIssueApiReviewIssuesIssueIdMergePost,
  updateIssueApiReviewIssuesIssueIdPatch,
} from '@/lib/legacy-api-client';
import { reviewIssuesKeys } from './keys';

export function useUpdateReviewIssue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { issueId: number; body: IssueUpdate }) => {
      const { data, error } = await updateIssueApiReviewIssuesIssueIdPatch({
        client: legacyApiClient,
        path: { issue_id: input.issueId },
        body: input.body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reviewIssuesKeys.all });
    },
  });
}

export function useBatchUpdateReviewIssues() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: IssueBatchUpdate) => {
      const { data, error } =
        await batchUpdateIssuesApiReviewIssuesBatchUpdatePost({
          client: legacyApiClient,
          body,
        });
      if (error !== undefined) throw error;
      return (data ?? {}) as Record<string, unknown>;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reviewIssuesKeys.all });
    },
  });
}

export function useMergeReviewIssue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { sourceIssueId: number; targetId: number }) => {
      const { data, error } = await mergeIssueApiReviewIssuesIssueIdMergePost({
        client: legacyApiClient,
        path: { issue_id: input.sourceIssueId },
        body: { target_id: input.targetId },
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reviewIssuesKeys.all });
    },
  });
}
