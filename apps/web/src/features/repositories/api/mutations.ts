'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  type ConnectionCheckInput,
  createRepositoryApiRepositoriesPost,
  deleteRepositoryApiRepositoriesRepositoryIdDelete,
  enqueueConnectionCheckApiConnectionChecksPost,
  type GateSettingPayload,
  type PremergeSetting,
  preflightRepositoryApiRepositoriesPreflightPost,
  type ProjectAgentInput,
  type ProjectLimits,
  type ProjectNotificationPolicy,
  type PublicationSetting,
  putNotificationPolicyApiRepositoriesRepositoryIdNotificationPolicyPut,
  type RepositoryCreate,
  type RepositoryUpdate,
  rotateWebhookTokenApiRepositoriesRepositoryIdWebhookTokenRotatePost,
  saveApiRepositoriesRepositoryIdLimitsPut,
  saveGateSettingApiRepositoriesRepositoryIdGitlabGatePut,
  saveSettingApiRepositoriesRepositoryIdGitlabPublicationPut,
  saveSettingApiRepositoriesRepositoryIdPremergePut,
  updateProjectApiRepositoriesRepositoryIdAgentSettingsPut,
  updateRepositoryApiRepositoriesRepositoryIdPatch,
} from '@/lib/legacy-api-client';
import { repositoriesKeys } from './keys';

export function useCreateRepositoryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: async (body: RepositoryCreate) => {
      const preflight = await preflightRepositoryApiRepositoriesPreflightPost({
        client: legacyApiClient,
        body,
      });
      if (preflight.error !== undefined) throw preflight.error;
      const { data, error } = await createRepositoryApiRepositoriesPost({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data as Record<string, unknown>;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: repositoriesKeys.all });
    },
  });
}

export function useUpdateRepositoryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      repositoryId: number;
      body: RepositoryUpdate;
    }) => {
      const { data, error } =
        await updateRepositoryApiRepositoriesRepositoryIdPatch({
          client: legacyApiClient,
          path: { repository_id: input.repositoryId },
          body: input.body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repositoriesKeys.all });
    },
  });
}

export function useDeleteRepositoryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (repositoryId: number) => {
      const { data, error } =
        await deleteRepositoryApiRepositoriesRepositoryIdDelete({
          client: legacyApiClient,
          path: { repository_id: repositoryId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repositoriesKeys.all });
    },
  });
}

export function useRotateWebhookTokenMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (repositoryId: number) => {
      const { data, error } =
        await rotateWebhookTokenApiRepositoriesRepositoryIdWebhookTokenRotatePost(
          {
            client: legacyApiClient,
            path: { repository_id: repositoryId },
          },
        );
      if (error !== undefined) throw error;
      return data as Record<string, unknown>;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repositoriesKeys.all });
    },
  });
}

export function useSaveRepositoryLimitsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      repositoryId: number;
      body: ProjectLimits;
    }) => {
      const { data, error } = await saveApiRepositoriesRepositoryIdLimitsPut({
        client: legacyApiClient,
        path: { repository_id: input.repositoryId },
        body: input.body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: repositoriesKeys.limits(input.repositoryId),
      });
    },
  });
}

export function useSaveRepositoryPremergeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      repositoryId: number;
      body: PremergeSetting;
    }) => {
      const { data, error } =
        await saveSettingApiRepositoriesRepositoryIdPremergePut({
          client: legacyApiClient,
          path: { repository_id: input.repositoryId },
          body: input.body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: repositoriesKeys.premerge(input.repositoryId),
      });
    },
  });
}

export function useSaveRepositoryGitlabGateMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      repositoryId: number;
      body: GateSettingPayload;
    }) => {
      const { data, error } =
        await saveGateSettingApiRepositoriesRepositoryIdGitlabGatePut({
          client: legacyApiClient,
          path: { repository_id: input.repositoryId },
          body: input.body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: repositoriesKeys.gitlabGate(input.repositoryId),
      });
    },
  });
}

export function useSaveRepositoryGitlabPublicationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      repositoryId: number;
      body: PublicationSetting;
    }) => {
      const { data, error } =
        await saveSettingApiRepositoriesRepositoryIdGitlabPublicationPut({
          client: legacyApiClient,
          path: { repository_id: input.repositoryId },
          body: input.body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: repositoriesKeys.gitlabPublication(input.repositoryId),
      });
    },
  });
}

export function useSaveRepositoryNotificationPolicyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      repositoryId: number;
      body: ProjectNotificationPolicy;
    }) => {
      const { data, error } =
        await putNotificationPolicyApiRepositoriesRepositoryIdNotificationPolicyPut(
          {
            client: legacyApiClient,
            path: { repository_id: input.repositoryId },
            body: input.body,
          },
        );
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repositoriesKeys.all });
    },
  });
}

export function useSaveRepositoryAgentSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      repositoryId: number;
      body: ProjectAgentInput;
    }) => {
      const { data, error } =
        await updateProjectApiRepositoriesRepositoryIdAgentSettingsPut({
          client: legacyApiClient,
          path: { repository_id: input.repositoryId },
          body: input.body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: repositoriesKeys.agentSettings(input.repositoryId),
      });
    },
  });
}

export function useEnqueueConnectionCheckMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: ConnectionCheckInput) => {
      const { data, error } =
        await enqueueConnectionCheckApiConnectionChecksPost({
          client: legacyApiClient,
          body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, body) => {
      if (body.repository_id) {
        void queryClient.invalidateQueries({
          queryKey: repositoriesKeys.connectionChecks(body.repository_id),
        });
      }
    },
  });
}
