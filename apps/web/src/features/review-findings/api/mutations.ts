'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  type BatchFeedback,
  batchApiReviewFindingsBatchFeedbackPost,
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
      void queryClient.invalidateQueries({ queryKey: reviewFindingsKeys.all });
    },
  });
}

export function useBatchFindingFeedback() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: BatchFeedback) => {
      const { data, error } = await batchApiReviewFindingsBatchFeedbackPost({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return (data ?? {}) as Record<string, unknown>;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reviewFindingsKeys.all });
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
      void queryClient.invalidateQueries({ queryKey: reviewFindingsKeys.all });
    },
  });
}
