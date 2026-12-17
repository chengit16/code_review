'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  type AlertConfig,
  maintenancePruneApiMaintenancePrunePost,
  pruneOrphansApiMaintenanceOrphansPrunePost,
  retryApiAlertsDeliveryIdRetryPost,
  saveApiAlertsConfigPut,
  saveApiWorkerSchedulerConfigPut,
  type SchedulerConfigRequest,
} from '@/lib/legacy-api-client';
import { operationsKeys } from './keys';

export function useRetryAlertMutation() {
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
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: operationsKeys.alerts(),
      });
    },
  });
}

export function useSaveAlertConfigMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: AlertConfig) => {
      const { data, error } = await saveApiAlertsConfigPut({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: operationsKeys.alerts(),
      });
    },
  });
}

export function useSaveWorkerSchedulerMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: SchedulerConfigRequest) => {
      const { data, error } = await saveApiWorkerSchedulerConfigPut({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data as Record<string, unknown>;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: operationsKeys.scheduler(),
      });
      void queryClient.invalidateQueries({
        queryKey: operationsKeys.overview(),
      });
    },
  });
}

export function usePruneArtifactsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (days?: number) => {
      const { data, error } = await maintenancePruneApiMaintenancePrunePost({
        client: legacyApiClient,
        ...(days != null ? { query: { days } } : {}),
      });
      if (error !== undefined) throw error;
      return data as Record<string, unknown>;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: operationsKeys.all });
    },
  });
}

export function usePruneOrphansMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await pruneOrphansApiMaintenanceOrphansPrunePost({
        client: legacyApiClient,
      });
      if (error !== undefined) throw error;
      return data as Record<string, unknown>;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: operationsKeys.all });
    },
  });
}
