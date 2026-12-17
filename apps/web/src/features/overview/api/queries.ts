import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  effectivenessApiReviewEffectivenessGet,
  healthApiHealthGet,
  listRepositoriesApiRepositoriesGet,
  overviewApiOverviewGet,
} from '@/lib/legacy-api-client';
import {
  effectivenessSnapshotSchema,
  legacyHealthSchema,
  overviewRepositoryListSchema,
  overviewSchema,
} from '../schema';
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

export const overviewRepositoriesQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: overviewKeys.repositories(),
    queryFn: async () => {
      const { data, error } = await listRepositoriesApiRepositoriesGet({
        client,
      });
      if (error !== undefined || data === undefined) {
        return [];
      }
      return overviewRepositoryListSchema.parse(data);
    },
    retry: false,
  });

export const overviewEffectivenessQuery = (
  days: number,
  repositoryId: string,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: overviewKeys.effectiveness(days, repositoryId),
    queryFn: async () => {
      const parsedRepoId =
        repositoryId.length > 0 && /^\d+$/.test(repositoryId)
          ? Number(repositoryId)
          : undefined;
      const { data, error } = await effectivenessApiReviewEffectivenessGet({
        client,
        query: {
          days,
          dashboard: true,
          ...(parsedRepoId === undefined
            ? {}
            : { repository_id: parsedRepoId }),
        },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('项目统计响应为空');
      }
      return effectivenessSnapshotSchema.parse(data);
    },
    retry: false,
  });
