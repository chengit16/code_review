import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  alertsApiAlertsGet,
  deploymentApiDeploymentSummaryGet,
  listNotificationTargetsApiNotificationTargetsGet,
  maintenancePreviewApiMaintenancePreviewGet,
  operationsApiOperationsGet,
  operationsPerformanceApiOperationsPerformanceGet,
  readApiWorkerSchedulerConfigGet,
  reconciliationReportApiReconciliationGet,
  serviceAddressesApiServiceAddressesGet,
} from '@/lib/legacy-api-client';
import { operationsKeys } from './keys';

export const operationsOverviewQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: operationsKeys.overview(),
    queryFn: async () => {
      const { data, error } = await operationsApiOperationsGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('运维概览响应为空');
      }
      return data as Record<string, unknown>;
    },
    refetchInterval: 30_000,
    retry: false,
  });

export const operationsPerformanceQuery = (
  window: '24h' | '7d' | '30d',
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: operationsKeys.performance(window),
    queryFn: async () => {
      const { data, error } =
        await operationsPerformanceApiOperationsPerformanceGet({
          client,
          query: { window },
        });
      if (error !== undefined || data === undefined) return null;
      return data as Record<string, unknown>;
    },
    refetchInterval: 30_000,
    retry: false,
  });

export const operationsAlertsQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: operationsKeys.alerts(),
    queryFn: async () => {
      const { data, error } = await alertsApiAlertsGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('告警投递响应为空');
      }
      return data as Record<string, unknown>;
    },
    refetchInterval: 30_000,
    retry: false,
  });

export const workerSchedulerQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: operationsKeys.scheduler(),
    queryFn: async () => {
      const { data, error } = await readApiWorkerSchedulerConfigGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('调度器配置响应为空');
      }
      return data as Record<string, unknown>;
    },
    refetchInterval: 10_000,
    retry: false,
  });

export const maintenancePreviewQuery = (
  days = 90,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: operationsKeys.maintenancePreview(days),
    queryFn: async () => {
      const { data, error } = await maintenancePreviewApiMaintenancePreviewGet({
        client,
        query: { days },
      });
      if (error !== undefined || data === undefined) return null;
      return data as Record<string, unknown>;
    },
    retry: false,
  });

export const reconciliationReportQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: operationsKeys.reconciliation(),
    queryFn: async () => {
      const { data, error } = await reconciliationReportApiReconciliationGet({
        client,
      });
      if (error !== undefined || data === undefined) return null;
      return data as Record<string, unknown>;
    },
    retry: false,
  });

export const operationsServiceAddressesQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: operationsKeys.serviceAddresses(),
    queryFn: async () => {
      const { data, error } = await serviceAddressesApiServiceAddressesGet({
        client,
      });
      if (error !== undefined || data === undefined) return null;
      return data as Record<string, unknown>;
    },
    staleTime: 60_000,
    retry: false,
  });

export const operationsDeploymentSummaryQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: operationsKeys.deploymentSummary(),
    queryFn: async () => {
      const { data, error } = await deploymentApiDeploymentSummaryGet({
        client,
      });
      if (error !== undefined || data === undefined) return null;
      return data as Record<string, unknown>;
    },
    staleTime: 60_000,
    retry: false,
  });

export const operationsNotificationTargetsQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: operationsKeys.notificationTargets(),
    queryFn: async () => {
      const { data, error } =
        await listNotificationTargetsApiNotificationTargetsGet({ client });
      if (error !== undefined || !Array.isArray(data)) return [];
      return (data as Array<Record<string, unknown>>)
        .filter((item) => typeof item.id === 'number')
        .map((item) => ({
          id: Number(item.id),
          name: String(item.name ?? `飞书 #${String(item.id)}`),
        }));
    },
    staleTime: 60_000,
    retry: false,
  });
