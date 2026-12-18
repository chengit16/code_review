'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  checkServiceApiAgentCapabilitiesServicesServiceIdChecksPost,
  createApiJobsJobIdAgentComparisonsPost,
  createSchemeApiAgentCapabilitiesSchemesPost,
  createServiceApiAgentCapabilitiesServicesPost,
  createSkillApiAgentCapabilitiesSkillsPost,
  grantApiAgentCapabilitiesServicesServiceIdGrantsPut,
  type ManualEvolutionTrigger,
  type McpGrant,
  type McpInput,
  postManualEvolutionRunApiAgentEvolutionRunsPost,
  postRollbackEvolutionRunApiAgentEvolutionRunsRunIdRollbackPost,
  previewApiAgentCapabilitiesSchemesSchemeIdPreviewsPost,
  putEvolutionSampleStatusApiAgentEvolutionSamplesSampleIdStatusPut,
  putShadowSettingsApiAgentShadowSettingsPut,
  revokeApiAgentCapabilitiesServicesServiceIdGrantsRepositoryIdToolDelete,
  type SchemeInput,
  setDefaultApiAgentCapabilitiesSchemesSchemeIdDefaultPut,
  setPublicationApiAgentCapabilitiesSchemesSchemeIdPublicationPut,
  setServiceEnabledApiAgentCapabilitiesServicesServiceIdEnabledPut,
  type ShadowSettingsInput,
  type SkillInput,
} from '@/lib/legacy-api-client';
import { agentCenterKeys } from './keys';

export function useCreateAgentSchemeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: SchemeInput) => {
      const { data, error } = await createSchemeApiAgentCapabilitiesSchemesPost(
        {
          client: legacyApiClient,
          body,
        },
      );
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.catalog(),
      });
    },
  });
}

export function useToggleSchemePublicationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { schemeId: number; enabled: boolean }) => {
      const { data, error } =
        await setPublicationApiAgentCapabilitiesSchemesSchemeIdPublicationPut({
          client: legacyApiClient,
          path: { scheme_id: input.schemeId },
          body: { enabled: input.enabled },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.catalog(),
      });
    },
  });
}

export function useSetDefaultSchemeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { schemeId: number; expectedId: number }) => {
      const { data, error } =
        await setDefaultApiAgentCapabilitiesSchemesSchemeIdDefaultPut({
          client: legacyApiClient,
          path: { scheme_id: input.schemeId },
          body: { expected_id: input.expectedId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.catalog(),
      });
    },
  });
}

export function usePreviewSchemeOnJobMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { schemeId: number; jobId: number }) => {
      const { data, error } =
        await previewApiAgentCapabilitiesSchemesSchemeIdPreviewsPost({
          client: legacyApiClient,
          path: { scheme_id: input.schemeId },
          body: { job_id: input.jobId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.schemeTrials(input.schemeId),
      });
    },
  });
}

export function useCreateSchemeTrialComparisonMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { jobId: number; schemeId: number }) => {
      const { data, error } = await createApiJobsJobIdAgentComparisonsPost({
        client: legacyApiClient,
        path: { job_id: input.jobId },
        body: {
          previous_id: null,
          request_key: `scheme-trial-${input.schemeId}-${input.jobId}-${Date.now()}`,
          source_attempt: 1,
          trial_scheme_id: input.schemeId,
        },
      });
      if (error !== undefined) throw error;
      return data as unknown as Record<string, unknown>;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.schemeTrials(input.schemeId),
      });
    },
  });
}

export function useSaveShadowSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: ShadowSettingsInput) => {
      const { data, error } = await putShadowSettingsApiAgentShadowSettingsPut({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.shadowSettings(),
      });
    },
  });
}

export function useCreateAgentSkillMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: SkillInput) => {
      const { data, error } = await createSkillApiAgentCapabilitiesSkillsPost({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.catalog(),
      });
    },
  });
}

export function useCreateMcpServiceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: McpInput) => {
      const { data, error } =
        await createServiceApiAgentCapabilitiesServicesPost({
          client: legacyApiClient,
          body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.catalog(),
      });
    },
  });
}

export function useToggleMcpServiceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { serviceId: number; enabled: boolean }) => {
      const { data, error } =
        await setServiceEnabledApiAgentCapabilitiesServicesServiceIdEnabledPut({
          client: legacyApiClient,
          path: { service_id: input.serviceId },
          body: { enabled: input.enabled },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.catalog(),
      });
    },
  });
}

export function useCheckMcpServiceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (serviceId: number) => {
      const { data, error } =
        await checkServiceApiAgentCapabilitiesServicesServiceIdChecksPost({
          client: legacyApiClient,
          path: { service_id: serviceId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.catalog(),
      });
    },
  });
}

export function useGrantMcpToolMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { serviceId: number; body: McpGrant }) => {
      const { data, error } =
        await grantApiAgentCapabilitiesServicesServiceIdGrantsPut({
          client: legacyApiClient,
          path: { service_id: input.serviceId },
          body: input.body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.catalog(),
      });
    },
  });
}

export function useRevokeMcpToolMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      serviceId: number;
      repositoryId: number;
      tool: string;
    }) => {
      const { data, error } =
        await revokeApiAgentCapabilitiesServicesServiceIdGrantsRepositoryIdToolDelete(
          {
            client: legacyApiClient,
            path: {
              service_id: input.serviceId,
              repository_id: input.repositoryId,
              tool: input.tool,
            },
          },
        );
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.catalog(),
      });
    },
  });
}

export function useTriggerManualEvolutionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: ManualEvolutionTrigger) => {
      const { data, error } =
        await postManualEvolutionRunApiAgentEvolutionRunsPost({
          client: legacyApiClient,
          body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.evolutionRuns(),
      });
    },
  });
}

export function useRollbackEvolutionRunMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (runId: number) => {
      const { data, error } =
        await postRollbackEvolutionRunApiAgentEvolutionRunsRunIdRollbackPost({
          client: legacyApiClient,
          path: { run_id: runId },
          body: { reason: '人工确认回滚', pause_auto_publish: true },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.evolutionRuns(),
      });
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.evolutionDashboard(),
      });
    },
  });
}

export function useUpdateEvolutionSampleStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      sampleId: number;
      status: 'generalizable' | 'pending_observation' | 'ignored';
    }) => {
      const { data, error } =
        await putEvolutionSampleStatusApiAgentEvolutionSamplesSampleIdStatusPut(
          {
            client: legacyApiClient,
            path: { sample_id: input.sampleId },
            body: { status: input.status },
          },
        );
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: agentCenterKeys.all,
      });
    },
  });
}
