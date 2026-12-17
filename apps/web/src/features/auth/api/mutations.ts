'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  type LoginRequest,
  loginApiAuthLoginPost,
  logoutApiAuthLogoutPost,
} from '@/lib/legacy-api-client';
import { authKeys } from './keys';

export function useLegacyLoginMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: LoginRequest) => {
      const { data, error } = await loginApiAuthLoginPost({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('登录响应为空');
      }
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: authKeys.all });
    },
  });
}

export function useLegacyLogoutMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { error } = await logoutApiAuthLogoutPost({
        client: legacyApiClient,
      });
      if (error !== undefined) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: authKeys.all });
    },
  });
}
