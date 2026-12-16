import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  effectiveApiRepositoriesRepositoryIdEffectiveConfigurationGet,
  listRepositoriesApiRepositoriesGet,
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
      return data;
    },
    retry: false,
  });
