'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  type BackfillRequest,
  batchEnqueueApiRepositoriesRepositoryIdMrsBatchEnqueuePost,
  batchRetryApiJobsBatchRetryPost,
  type BudgetAuthorization,
  cancelApiJobsJobIdCancelPost,
  clearApiJobsJobIdFindingFeedbackFindingIdDelete,
  createApiJobsJobIdRecoveriesPost,
  type DeleteTaskRequest,
  enqueueApiRepositoriesRepositoryIdMrsBackfillPost,
  type FindingFeedbackWrite,
  postOverrideApiJobsJobIdGitlabGateOverridePost,
  postResyncApiJobsJobIdGitlabGateResyncPost,
  postRevokeOverrideApiJobsJobIdGitlabGateRevokeOverridePost,
  prepareApiJobsJobIdGitlabPublicationsPreparePost,
  putApiJobsJobIdFindingFeedbackFindingIdPut,
  type RecoveryCreate,
  removeApiJobsJobIdDelete,
  requestCancelApiReviewRecoveriesRecoveryIdCancelPost,
  retryApiGitlabPublicationsPublicationIdRetryPost,
  retryJobApiJobsJobIdRetryPost,
  retryNotificationApiJobsJobIdNotificationRetryPost,
  retrySupplementApiRecoveryDeliveriesDeliveryIdRetryPost,
  setBudgetApiJobsJobIdRecoveryBudgetPut,
} from '@/lib/legacy-api-client';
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
      void queryClient.invalidateQueries({ queryKey: reviewJobsKeys.all });
    },
  });
}

export function useBatchRetryReviewJobs() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ids: number[]) => {
      const { data, error } = await batchRetryApiJobsBatchRetryPost({
        client: legacyApiClient,
        body: { ids },
      });
      if (error !== undefined) throw error;
      return (data ?? []) as Array<Record<string, unknown>>;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reviewJobsKeys.all });
    },
  });
}

export function useCancelReviewJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: number) => {
      const { data, error } = await cancelApiJobsJobIdCancelPost({
        client: legacyApiClient,
        path: { job_id: jobId },
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reviewJobsKeys.all });
    },
  });
}

export function useDeleteReviewJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { jobId: number; body: DeleteTaskRequest }) => {
      const { data, error } = await removeApiJobsJobIdDelete({
        client: legacyApiClient,
        path: { job_id: input.jobId },
        body: input.body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reviewJobsKeys.all });
    },
  });
}

export function useRetryJobNotification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: number) => {
      const { data, error } =
        await retryNotificationApiJobsJobIdNotificationRetryPost({
          client: legacyApiClient,
          path: { job_id: jobId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, jobId) => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.detail(jobId),
      });
    },
  });
}

export function useResyncGitlabGate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: number) => {
      const { data, error } = await postResyncApiJobsJobIdGitlabGateResyncPost({
        client: legacyApiClient,
        path: { job_id: jobId },
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, jobId) => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.detail(jobId),
      });
    },
  });
}

export function useOverrideGitlabGate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { jobId: number; reason: string }) => {
      const { data, error } =
        await postOverrideApiJobsJobIdGitlabGateOverridePost({
          client: legacyApiClient,
          path: { job_id: input.jobId },
          body: { reason: input.reason },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.detail(input.jobId),
      });
    },
  });
}

export function useRevokeGitlabGateOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: number) => {
      const { data, error } =
        await postRevokeOverrideApiJobsJobIdGitlabGateRevokeOverridePost({
          client: legacyApiClient,
          path: { job_id: jobId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, jobId) => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.detail(jobId),
      });
    },
  });
}

export function usePrepareGitlabPublications() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: number) => {
      const { data, error } =
        await prepareApiJobsJobIdGitlabPublicationsPreparePost({
          client: legacyApiClient,
          path: { job_id: jobId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, jobId) => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.detail(jobId),
      });
    },
  });
}

export function useRetryGitlabPublication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { jobId: number; publicationId: number }) => {
      const { data, error } =
        await retryApiGitlabPublicationsPublicationIdRetryPost({
          client: legacyApiClient,
          path: { publication_id: input.publicationId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.detail(input.jobId),
      });
    },
  });
}

export function useSaveJobFindingFeedback() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      jobId: number;
      findingId: string;
      body: FindingFeedbackWrite;
    }) => {
      const { data, error } = await putApiJobsJobIdFindingFeedbackFindingIdPut({
        client: legacyApiClient,
        path: { job_id: input.jobId, finding_id: input.findingId },
        body: input.body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.detail(input.jobId),
      });
    },
  });
}

export function useClearJobFindingFeedback() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      jobId: number;
      findingId: string;
      sourceAttempt: number;
      revision: number;
    }) => {
      const { data, error } =
        await clearApiJobsJobIdFindingFeedbackFindingIdDelete({
          client: legacyApiClient,
          path: { job_id: input.jobId, finding_id: input.findingId },
          query: {
            source_attempt: input.sourceAttempt,
            revision: input.revision,
          },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.detail(input.jobId),
      });
    },
  });
}

export function useCreateJobRecovery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { jobId: number; body: RecoveryCreate }) => {
      const { data, error } = await createApiJobsJobIdRecoveriesPost({
        client: legacyApiClient,
        path: { job_id: input.jobId },
        body: input.body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.recoveries(input.jobId),
      });
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.recoveryEligibility(input.jobId),
      });
    },
  });
}

export function useUpdateJobRecoveryBudget() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { jobId: number; body: BudgetAuthorization }) => {
      const { data, error } = await setBudgetApiJobsJobIdRecoveryBudgetPut({
        client: legacyApiClient,
        path: { job_id: input.jobId },
        body: input.body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.recoveryEligibility(input.jobId),
      });
    },
  });
}

export function useCancelJobRecovery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { jobId: number; recoveryId: number }) => {
      const { data, error } =
        await requestCancelApiReviewRecoveriesRecoveryIdCancelPost({
          client: legacyApiClient,
          path: { recovery_id: input.recoveryId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.recoveries(input.jobId),
      });
    },
  });
}

export function useRetryRecoveryDelivery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { jobId: number; deliveryId: number }) => {
      const { data, error } =
        await retrySupplementApiRecoveryDeliveriesDeliveryIdRetryPost({
          client: legacyApiClient,
          path: { delivery_id: input.deliveryId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.recoveryDeliveries(input.jobId),
      });
    },
  });
}

export function useBatchEnqueueMrs() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { repositoryId: number; ids: number[] }) => {
      const { data, error } =
        await batchEnqueueApiRepositoriesRepositoryIdMrsBatchEnqueuePost({
          client: legacyApiClient,
          path: { repository_id: input.repositoryId },
          body: { ids: input.ids },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reviewJobsKeys.all });
    },
  });
}

export function useEnqueueMrBackfill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      repositoryId: number;
      body: BackfillRequest;
    }) => {
      const { data, error } =
        await enqueueApiRepositoriesRepositoryIdMrsBackfillPost({
          client: legacyApiClient,
          path: { repository_id: input.repositoryId },
          body: input.body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: reviewJobsKeys.backfills(),
      });
    },
  });
}
