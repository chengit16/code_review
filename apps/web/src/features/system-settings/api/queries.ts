import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  getLdapSettingsApiAuthLdapGet,
  listConnectionChecksApiConnectionChecksGet,
  listModelProfilesApiModelProfilesGet,
  listNotificationTargetsApiNotificationTargetsGet,
  listRepositoriesApiRepositoriesGet,
  listUsersApiAuthUsersGet,
  modeApiAuthModeGet,
  modelUsageApiModelProfileUsageGet,
  readConfigApiFeedbackConfigGet,
} from '@/lib/legacy-api-client';
import { systemSettingsKeys } from './keys';

export const modelProfilesQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: systemSettingsKeys.models(),
    queryFn: async () => {
      const { data, error } = await listModelProfilesApiModelProfilesGet({
        client,
      });
      if (error !== undefined || !Array.isArray(data)) {
        throw error ?? new Error('无法读取评审模型配置');
      }
      return data as Array<Record<string, unknown>>;
    },
    retry: false,
  });

export const modelProfileUsageQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: systemSettingsKeys.modelUsage(),
    queryFn: async () => {
      const { data, error } = await modelUsageApiModelProfileUsageGet({
        client,
      });
      if (error !== undefined || data === undefined) return {};
      return data as Record<string, unknown>;
    },
    retry: false,
  });

export const notificationTargetsQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: systemSettingsKeys.feishu(),
    queryFn: async () => {
      const { data, error } =
        await listNotificationTargetsApiNotificationTargetsGet({ client });
      if (error !== undefined || !Array.isArray(data)) {
        throw error ?? new Error('无法读取飞书配置');
      }
      return data as Array<Record<string, unknown>>;
    },
    retry: false,
  });

export const notificationTargetProjectsQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: [...systemSettingsKeys.feishu(), 'projects'],
    queryFn: async () => {
      const { data, error } = await listRepositoriesApiRepositoriesGet({
        client,
      });
      if (error !== undefined || !Array.isArray(data)) {
        throw error ?? new Error('无法读取关联项目');
      }
      return (data as Record<string, unknown>[]).flatMap((repo) =>
        typeof repo.name === 'string' &&
        typeof repo.feishu_target_id === 'number'
          ? [{ id: repo.id, name: repo.name, targetId: repo.feishu_target_id }]
          : [],
      );
    },
    retry: false,
  });

export const settingsConnectionChecksQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: systemSettingsKeys.connectionChecks(),
    queryFn: async () => {
      const { data, error } = await listConnectionChecksApiConnectionChecksGet({
        client,
      });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data as Array<Record<string, unknown>>;
    },
    refetchInterval: 10_000,
    retry: false,
  });

export const feedbackConfigQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: systemSettingsKeys.feedbackConfig(),
    queryFn: async () => {
      const { data, error } = await readConfigApiFeedbackConfigGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('无法读取反馈联动配置');
      }
      return data as Record<string, unknown>;
    },
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

export const settingsAuthModeQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: systemSettingsKeys.authMode(),
    queryFn: async () => {
      const { data, error } = await modeApiAuthModeGet({ client });
      if (error !== undefined || data === undefined) return null;
      return data as Record<string, unknown>;
    },
    retry: false,
  });

export const settingsAuthUsersQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: systemSettingsKeys.authUsers(),
    queryFn: async () => {
      const { data, error } = await listUsersApiAuthUsersGet({ client });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data as Array<Record<string, unknown>>;
    },
    retry: false,
  });

export const settingsAuthLdapQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: systemSettingsKeys.authLdap(),
    queryFn: async () => {
      const { data, error } = await getLdapSettingsApiAuthLdapGet({ client });
      if (error !== undefined || data === undefined) return null;
      return data as Record<string, unknown>;
    },
    retry: false,
  });
