'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api';
import {
  type CreateAgentSchemeDto,
  createAgentScheme,
  deleteAgentScheme,
} from '@/lib/api-client';
import { agentSchemeKeys } from './keys';

export function useCreateAgentScheme() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: async (input: CreateAgentSchemeDto) => {
      const { data, error } = await createAgentScheme({
        body: input,
        client: apiClient,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: agentSchemeKeys.list() });
      router.refresh();
    },
  });
}

export function useDeleteAgentScheme() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await deleteAgentScheme({
        path: { id },
        client: apiClient,
      });
      if (error !== undefined) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: agentSchemeKeys.list() });
      router.refresh();
    },
  });
}
