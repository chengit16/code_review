'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import { retryJobApiJobsJobIdRetryPost } from '@/lib/legacy-api-client';
import { reviewJobsKeys } from './keys';

export function useRetryReviewJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: number) => {
      const { data, error } = await retryJobApiJobsJobIdRetryPost({
        client: legacyApiClient,
        path: { job_id: jobId },
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: reviewJobsKeys.all });
    },
  });
}
