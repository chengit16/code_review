import { queryOptions } from '@tanstack/react-query';
import { apiClient, type Client } from '@/lib/api';
import { listAuditEvents } from '@/lib/api-client';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  configHistorySearchApiConfigHistorySearchGet,
  type ListAuditLogsApiAuditLogsGetData,
  listAuditLogsApiAuditLogsGet,
} from '@/lib/legacy-api-client';
import {
  configHistoryResponseSchema,
  legacyAuditResponseSchema,
} from '../schema';
import { auditLogsKeys, type ConfigHistoryKind } from './keys';

export type LegacyAuditFilter = NonNullable<
  ListAuditLogsApiAuditLogsGetData['query']
>;

export const v2AuditEventsQuery = (client: Client = apiClient) =>
  queryOptions({
    queryKey: auditLogsKeys.v2(),
    queryFn: async () => {
      const { data, error } = await listAuditEvents({
        client,
        query: { page: 1, pageSize: 30 },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('v2 审计日志响应为空');
      }
      return data;
    },
    retry: false,
  });

export const legacyAuditLogsQuery = (
  filter: LegacyAuditFilter = {},
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: [...auditLogsKeys.legacy(), JSON.stringify(filter)] as const,
    queryFn: async ({ signal }) => {
      const { data, error } = await listAuditLogsApiAuditLogsGet({
        client,
        query: filter,
        signal,
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('存量审计日志响应为空');
      }
      return legacyAuditResponseSchema.parse(data);
    },
    refetchInterval: 15_000,
    retry: false,
  });

export const configHistoryQuery = (
  kind: ConfigHistoryKind = 'repository',
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: auditLogsKeys.configHistory(kind),
    queryFn: async () => {
      const { data, error } =
        await configHistorySearchApiConfigHistorySearchGet({
          client,
          query: { kind, page: 1, page_size: 30 },
        });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('配置变更历史响应为空');
      }
      return configHistoryResponseSchema.parse(data);
    },
    retry: false,
  });
