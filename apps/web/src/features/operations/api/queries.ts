import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  alertsApiAlertsGet,
  operationsApiOperationsGet,
  readApiWorkerSchedulerConfigGet,
} from '@/lib/legacy-api-client';
import { operationsKeys } from './keys';

export const operationsSummaryQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: operationsKeys.summary(),
    queryFn: async () => {
      const { data, error } = await operationsApiOperationsGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('运维运行数据响应为空');
      }
      return data;
    },
    retry: false,
  });

export const operationsAlertsQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: operationsKeys.alerts(),
    queryFn: async () => {
      const { data, error } = await alertsApiAlertsGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('告警信息响应为空');
      }
      return data;
    },
    retry: false,
  });

export const workerSchedulerConfigQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: operationsKeys.scheduler(),
    queryFn: async () => {
      const { data, error } = await readApiWorkerSchedulerConfigGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('调度器配置响应为空');
      }
      return data;
    },
    retry: false,
  });
