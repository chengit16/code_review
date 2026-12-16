'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  fullReviewApiEventsEventIdFullReviewPost,
  retryEventApiEventsEventIdRetryPost,
} from '@/lib/legacy-api-client';
import { eventsKeys } from './keys';

export function useRetryEventMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (eventId: number) => {
      const { data, error } = await retryEventApiEventsEventIdRetryPost({
        client: legacyApiClient,
        path: { event_id: eventId },
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: eventsKeys.all });
    },
  });
}

export function useFullReviewEventMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (eventId: number) => {
      const { data, error } = await fullReviewApiEventsEventIdFullReviewPost({
        client: legacyApiClient,
        path: { event_id: eventId },
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: eventsKeys.all });
    },
  });
}
