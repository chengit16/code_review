import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  healthApiHealthGet,
  overviewApiOverviewGet,
} from '@/lib/legacy-api-client';
import { legacyHealthSchema, overviewSchema } from '../schema';
import { overviewKeys } from './keys';

export const overviewSummaryQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: overviewKeys.summary(),
    queryFn: async () => {
      const { data, error } = await overviewApiOverviewGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('运行概览响应为空');
      }
      return overviewSchema.parse(data);
    },
    retry: false,
  });

export const legacyHealthQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: overviewKeys.health(),
    queryFn: async () => {
      const { data, error } = await healthApiHealthGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('存量健康探针响应为空');
      }
      return legacyHealthSchema.parse(data);
    },
    retry: false,
  });
