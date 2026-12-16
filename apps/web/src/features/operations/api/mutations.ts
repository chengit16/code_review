'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import { retryApiAlertsDeliveryIdRetryPost } from '@/lib/legacy-api-client';
import { operationsKeys } from './keys';

export function useRetryAlertDeliveryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (deliveryId: number) => {
      const { data, error } = await retryApiAlertsDeliveryIdRetryPost({
        client: legacyApiClient,
        path: { delivery_id: deliveryId },
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: operationsKeys.alerts(),
      });
    },
  });
}
