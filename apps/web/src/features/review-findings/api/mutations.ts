'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  clearApiJobsJobIdFindingFeedbackFindingIdDelete,
  type FindingFeedbackWrite,
  putApiJobsJobIdFindingFeedbackFindingIdPut,
} from '@/lib/legacy-api-client';
import { reviewFindingsKeys } from './keys';

export interface SubmitFindingFeedbackInput {
  jobId: number;
  findingId: string;
  body: FindingFeedbackWrite;
}

export function useSubmitFindingFeedback() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: SubmitFindingFeedbackInput) => {
      const { data, error } = await putApiJobsJobIdFindingFeedbackFindingIdPut({
        client: legacyApiClient,
        path: { job_id: input.jobId, finding_id: input.findingId },
        body: input.body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: reviewFindingsKeys.all });
    },
  });
}

export function useClearFindingFeedback() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      jobId: number;
      findingId: string;
      sourceAttempt: number;
      revision: number;
    }) => {
      const { error } = await clearApiJobsJobIdFindingFeedbackFindingIdDelete({
        client: legacyApiClient,
        path: { job_id: input.jobId, finding_id: input.findingId },
        query: {
          source_attempt: input.sourceAttempt,
          revision: input.revision,
        },
      });
      if (error !== undefined) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: reviewFindingsKeys.all });
    },
  });
}
