'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api';
import {
  type CreateAgentReviewDto,
  cancelAgentReview,
  createAgentReview,
} from '@/lib/api-client';
import { agentReviewKeys } from './keys';

export function useCreateAgentReview() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: async (input: CreateAgentReviewDto) => {
      const { data, error } = await createAgentReview({
        body: input,
        client: apiClient,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: agentReviewKeys.all });
      router.refresh();
    },
  });
}

export function useCancelAgentReview() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await cancelAgentReview({
        path: { id },
        client: apiClient,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: agentReviewKeys.all });
      router.refresh();
    },
  });
}
