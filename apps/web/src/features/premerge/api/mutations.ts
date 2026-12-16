'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  cancelReviewApiPremergeReviewsReviewIdCancelPost,
  retryReviewApiPremergeReviewsReviewIdRetryPost,
} from '@/lib/legacy-api-client';
import { premergeKeys } from './keys';

export function useRetryPremergeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (reviewId: number) => {
      const { data, error } =
        await retryReviewApiPremergeReviewsReviewIdRetryPost({
          client: legacyApiClient,
          path: { review_id: reviewId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: premergeKeys.all });
    },
  });
}

export function useCancelPremergeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (reviewId: number) => {
      const { data, error } =
        await cancelReviewApiPremergeReviewsReviewIdCancelPost({
          client: legacyApiClient,
          path: { review_id: reviewId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: premergeKeys.all });
    },
  });
}
