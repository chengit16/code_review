'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  createUserApiAuthUsersPost,
  deleteUserApiAuthUsersUserIdDelete,
  postLdapTestApiAuthLdapTestPost,
} from '@/lib/legacy-api-client';
import type { CreateUserFormValues } from '../schema';
import { usersKeys } from './keys';

export function useCreateUserMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (values: CreateUserFormValues) => {
      const { data, error } = await createUserApiAuthUsersPost({
        client: legacyApiClient,
        body: values,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: usersKeys.list() });
    },
  });
}

export function useDeleteUserMutation() {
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
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: usersKeys.list() });
    },
  });
}

export function useTestLdapMutation() {
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await postLdapTestApiAuthLdapTestPost({
        client: legacyApiClient,
        body: {},
      });
      if (error !== undefined) throw error;
      return data;
    },
  });
}
