'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  createRepositoryApiRepositoriesPost,
  type RepositoryCreate,
} from '@/lib/legacy-api-client';
import { repositoriesKeys } from './keys';

export function useCreateRepositoryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: RepositoryCreate) => {
      const { data, error } = await createRepositoryApiRepositoriesPost({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: repositoriesKeys.all });
    },
  });
}
