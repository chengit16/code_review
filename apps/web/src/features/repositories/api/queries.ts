import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  effectiveApiRepositoriesRepositoryIdEffectiveConfigurationGet,
  getGateSettingApiRepositoriesRepositoryIdGitlabGateGet,
  getProjectApiRepositoriesRepositoryIdAgentSettingsGet,
  listConnectionChecksApiConnectionChecksGet,
  listRepositoriesApiRepositoriesGet,
  readApiRepositoriesRepositoryIdLimitsGet,
  repositoryReadinessApiRepositoryReadinessGet,
  serviceAddressesApiServiceAddressesGet,
  settingApiRepositoriesRepositoryIdGitlabPublicationGet,
  settingApiRepositoriesRepositoryIdPremergeGet,
} from '@/lib/legacy-api-client';
import { repositoryListSchema } from '../schema';
import { repositoriesKeys } from './keys';

export const repositoriesListQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: repositoriesKeys.list(),
    queryFn: async () => {
      const { data, error } = await listRepositoriesApiRepositoriesGet({
        client,
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('仓库列表响应为空');
      }
      return repositoryListSchema.parse(data);
    },
    retry: false,
  });

export const repositoryReadinessQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: repositoriesKeys.readiness(),
    queryFn: async () => {
      const { data, error } =
        await repositoryReadinessApiRepositoryReadinessGet({
          client,
        });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data as Array<Record<string, unknown>>;
    },
    refetchInterval: 15_000,
    retry: false,
  });

export const serviceAddressesQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: repositoriesKeys.serviceAddresses(),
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

export const repositoryEffectiveConfigQuery = (
  repositoryId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: repositoriesKeys.effective(repositoryId),
    queryFn: async () => {
      const { data, error } =
        await effectiveApiRepositoriesRepositoryIdEffectiveConfigurationGet({
          client,
          path: { repository_id: repositoryId },
        });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('仓库生效配置响应为空');
      }
      return data as Record<string, unknown>;
    },
    retry: false,
  });

export const repositoryLimitsQuery = (
  repositoryId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: repositoriesKeys.limits(repositoryId),
    queryFn: async () => {
      const { data, error } = await readApiRepositoriesRepositoryIdLimitsGet({
        client,
        path: { repository_id: repositoryId },
      });
      if (error !== undefined || data === undefined) return null;
      return data as Record<string, unknown>;
    },
    retry: false,
  });

export const repositoryPremergeQuery = (
  repositoryId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: repositoriesKeys.premerge(repositoryId),
    queryFn: async () => {
      const { data, error } =
        await settingApiRepositoriesRepositoryIdPremergeGet({
          client,
          path: { repository_id: repositoryId },
        });
      if (error !== undefined || data === undefined) return null;
      return data as Record<string, unknown>;
    },
    retry: false,
  });

export const repositoryGitlabGateQuery = (
  repositoryId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: repositoriesKeys.gitlabGate(repositoryId),
    queryFn: async () => {
      const { data, error } =
        await getGateSettingApiRepositoriesRepositoryIdGitlabGateGet({
          client,
          path: { repository_id: repositoryId },
        });
      if (error !== undefined || data === undefined) return null;
      return data as Record<string, unknown>;
    },
    retry: false,
  });

export const repositoryGitlabPublicationQuery = (
  repositoryId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: repositoriesKeys.gitlabPublication(repositoryId),
    queryFn: async () => {
      const { data, error } =
        await settingApiRepositoriesRepositoryIdGitlabPublicationGet({
          client,
          path: { repository_id: repositoryId },
        });
      if (error !== undefined || data === undefined) return null;
      return data as Record<string, unknown>;
    },
    retry: false,
  });

export const repositoryAgentSettingsQuery = (
  repositoryId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: repositoriesKeys.agentSettings(repositoryId),
    queryFn: async () => {
      const { data, error } =
        await getProjectApiRepositoriesRepositoryIdAgentSettingsGet({
          client,
          path: { repository_id: repositoryId },
        });
      if (error !== undefined || data === undefined) return null;
      return data as unknown as Record<string, unknown>;
    },
    retry: false,
  });

export const repositoryConnectionChecksQuery = (
  repositoryId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: repositoriesKeys.connectionChecks(repositoryId),
    queryFn: async () => {
      const { data, error } = await listConnectionChecksApiConnectionChecksGet({
        client,
      });
      if (error !== undefined || !Array.isArray(data)) return [];
      return (data as Array<Record<string, unknown>>).filter(
        (item) =>
          item.repository_id == null ||
          Number(item.repository_id) === repositoryId,
      );
    },
    refetchInterval: 5_000,
    retry: false,
  });
