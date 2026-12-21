'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  activateModelProfileApiModelProfilesProfileIdActivatePost,
  changeModeApiAuthModePut,
  createModelProfileApiModelProfilesPost,
  createNotificationTargetApiNotificationTargetsPost,
  createUserApiAuthUsersPost,
  deleteModelProfileApiModelProfilesProfileIdDelete,
  deleteNotificationTargetApiNotificationTargetsTargetIdDelete,
  deleteUserApiAuthUsersUserIdDelete,
  enqueueConnectionCheckApiConnectionChecksPost,
  type FeedbackConfigUpdateRequest,
  getModelCatalogApiModelCatalogPost,
  type LdapSettingsUpdate,
  type LdapTestInput,
  type ModelCatalogInput,
  type ModelProfileCreate,
  type ModelProfileUpdate,
  type NotificationTargetCreate,
  type NotificationTargetUpdate,
  postLdapTestApiAuthLdapTestPost,
  putLdapSettingsApiAuthLdapPut,
  saveConfigApiFeedbackConfigPut,
  testConfigApiFeedbackConfigTestPost,
  testLocalConfigApiFeedbackConfigTestLocalPost,
  updateModelProfileApiModelProfilesProfileIdPatch,
  updateNotificationTargetApiNotificationTargetsTargetIdPatch,
  updateUserApiAuthUsersUserIdPatch,
  type UserCreate,
  type UserUpdate,
} from '@/lib/legacy-api-client';
import { systemSettingsKeys } from './keys';

export function useCreateModelProfileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      body: ModelProfileCreate & { reasoning_effort?: string | null },
    ) => {
      const { data, error } = await createModelProfileApiModelProfilesPost({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.models(),
      });
    },
  });
}

export function useUpdateModelProfileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      profileId: number;
      body: ModelProfileUpdate & { reasoning_effort?: string | null };
    }) => {
      const { data, error } =
        await updateModelProfileApiModelProfilesProfileIdPatch({
          client: legacyApiClient,
          path: { profile_id: input.profileId },
          body: input.body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.models(),
      });
    },
  });
}

export function useDeleteModelProfileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (profileId: number) => {
      const { data, error } =
        await deleteModelProfileApiModelProfilesProfileIdDelete({
          client: legacyApiClient,
          path: { profile_id: profileId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.models(),
      });
    },
  });
}

export function useActivateModelProfileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (profileId: number) => {
      const { data, error } =
        await activateModelProfileApiModelProfilesProfileIdActivatePost({
          client: legacyApiClient,
          path: { profile_id: profileId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.models(),
      });
    },
  });
}

export function useFetchModelCatalogMutation() {
  return useMutation({
    mutationFn: async (body: ModelCatalogInput) => {
      const { data, error } = await getModelCatalogApiModelCatalogPost({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data as Record<string, unknown>;
    },
  });
}

export function useTestModelConnectionMutation() {
  return useMutation({
    mutationFn: async (profileId: number) => {
      const { data, error } =
        await enqueueConnectionCheckApiConnectionChecksPost({
          client: legacyApiClient,
          body: { kind: 'model', model_profile_id: profileId },
        });
      if (error !== undefined) throw error;
      return data;
    },
  });
}

export function useCreateNotificationTargetMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: NotificationTargetCreate) => {
      const { data, error } =
        await createNotificationTargetApiNotificationTargetsPost({
          client: legacyApiClient,
          body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.feishu(),
      });
    },
  });
}

export function useUpdateNotificationTargetMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      targetId: number;
      body: NotificationTargetUpdate;
    }) => {
      const { data, error } =
        await updateNotificationTargetApiNotificationTargetsTargetIdPatch({
          client: legacyApiClient,
          path: { target_id: input.targetId },
          body: input.body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.feishu(),
      });
    },
  });
}

export function useDeleteNotificationTargetMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (targetId: number) => {
      const { data, error } =
        await deleteNotificationTargetApiNotificationTargetsTargetIdDelete({
          client: legacyApiClient,
          path: { target_id: targetId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.feishu(),
      });
    },
  });
}

export function useTestFeishuTargetMutation() {
  return useMutation({
    mutationFn: async (targetId: number) => {
      const { data, error } =
        await enqueueConnectionCheckApiConnectionChecksPost({
          client: legacyApiClient,
          body: { kind: 'feishu', notification_target_id: targetId },
        });
      if (error !== undefined) throw error;
      return data;
    },
  });
}

export function useSaveFeedbackConfigMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: FeedbackConfigUpdateRequest) => {
      const { data, error, response } = await saveConfigApiFeedbackConfigPut({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) {
        const rawErr: unknown = error;
        const status = response?.status;
        const enriched =
          rawErr && typeof rawErr === 'object'
            ? Object.assign(
                new Error(
                  String(
                    (rawErr as { detail?: unknown; message?: unknown })
                      .detail ??
                      (rawErr as { message?: unknown }).message ??
                      '保存配置失败',
                  ),
                ),
                rawErr,
                { status },
              )
            : Object.assign(new Error(String(rawErr)), { status });
        throw enriched;
      }
      return data;
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['feedback', 'targets'] });
      if (data !== undefined) {
        queryClient.setQueryData(systemSettingsKeys.feedbackConfig(), data);
        return;
      }
      return queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.feedbackConfig(),
      });
    },
  });
}

export function useTestFeedbackGitlabMutation() {
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await testConfigApiFeedbackConfigTestPost({
        client: legacyApiClient,
      });
      if (error !== undefined) throw error;
      return data as Record<string, unknown>;
    },
  });
}

export function useTestFeedbackLocalRepoMutation() {
  return useMutation({
    mutationFn: async () => {
      const { data, error } =
        await testLocalConfigApiFeedbackConfigTestLocalPost({
          client: legacyApiClient,
        });
      if (error !== undefined) throw error;
      return data as Record<string, unknown>;
    },
  });
}

export function useChangeAuthModeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (usersEnabled: boolean) => {
      const { data, error } = await changeModeApiAuthModePut({
        client: legacyApiClient,
        body: { users_enabled: usersEnabled },
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.authMode(),
      });
    },
  });
}

export function useCreateAuthUserMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: UserCreate) => {
      const { data, error } = await createUserApiAuthUsersPost({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.authUsers(),
      });
    },
  });
}

export function useUpdateAuthUserMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { userId: number; body: UserUpdate }) => {
      const { data, error } = await updateUserApiAuthUsersUserIdPatch({
        client: legacyApiClient,
        path: { user_id: input.userId },
        body: input.body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.authUsers(),
      });
    },
  });
}

export function useDeleteAuthUserMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (userId: number) => {
      const { data, error } = await deleteUserApiAuthUsersUserIdDelete({
        client: legacyApiClient,
        path: { user_id: userId },
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.authUsers(),
      });
    },
  });
}

export function useSaveLdapSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: LdapSettingsUpdate) => {
      const { data, error } = await putLdapSettingsApiAuthLdapPut({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: systemSettingsKeys.authLdap(),
      });
    },
  });
}

export function useTestLdapSettingsMutation() {
  return useMutation({
    mutationFn: async (body: LdapTestInput) => {
      const { data, error } = await postLdapTestApiAuthLdapTestPost({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data as Record<string, unknown>;
    },
  });
}
