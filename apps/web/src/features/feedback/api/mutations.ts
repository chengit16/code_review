'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  createIssueApiFeedbackPost,
  type FeedbackCreateRequest,
} from '@/lib/legacy-api-client';
import { feedbackKeys } from './keys';

export function useCreateFeedbackIssue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: FeedbackCreateRequest) => {
      const { data, error } = await createIssueApiFeedbackPost({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: feedbackKeys.list() });
    },
  });
}
