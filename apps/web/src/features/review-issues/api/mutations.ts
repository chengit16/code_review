'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  type IssueUpdate,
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
      queryClient.invalidateQueries({ queryKey: reviewIssuesKeys.all });
    },
  });
}
