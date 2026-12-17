import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  effectivenessApiReviewEffectivenessGet,
  failedCommentsApiReviewEffectivenessPublicationFailuresGet,
  failuresApiReviewEffectivenessFailuresGet,
  findingsApiReviewEffectivenessFindingsGet,
  healthApiHealthGet,
  listModelProfilesApiModelProfilesGet,
  listRepositoriesApiRepositoriesGet,
  overviewApiOverviewGet,
} from '@/lib/legacy-api-client';
import {
  effectivenessSnapshotSchema,
  failureDetailPageSchema,
  legacyHealthSchema,
  overviewRepositoryListSchema,
  overviewSchema,
  qualitySamplesPageSchema,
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
    refetchInterval: (query) => {
      const active =
        query.state.data?.activity?.total ??
        (query.state.data?.summary.running ?? 0) +
          (query.state.data?.summary.queued ?? 0);
      return active > 0 ? 5_000 : 30_000;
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
    refetchInterval: 10_000,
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

export const overviewModelsQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: overviewKeys.models(),
    queryFn: async () => {
      const { data, error } = await listModelProfilesApiModelProfilesGet({
        client,
      });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data as Array<{
        enabled?: boolean;
        model?: string;
        has_api_key?: boolean;
      }>;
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
    refetchInterval: 30_000,
    retry: false,
  });

export const overviewQualitySamplesQuery = (
  params: {
    days: number;
    repositoryId: string;
    feedback: 'all' | 'helpful' | 'false_positive' | 'ignored' | 'unmarked';
    category: string;
    severity: string;
    page: number;
    since?: string | null;
    until?: string | null;
  },
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: overviewKeys.qualitySamples(JSON.stringify(params)),
    queryFn: async () => {
      const parsedRepoId =
        params.repositoryId.length > 0 && /^\d+$/.test(params.repositoryId)
          ? Number(params.repositoryId)
          : undefined;
      const { data, error } = await findingsApiReviewEffectivenessFindingsGet({
        client,
        query: {
          days: params.days,
          feedback: params.feedback,
          page: params.page,
          page_size: 10,
          ...(parsedRepoId === undefined
            ? {}
            : { repository_id: parsedRepoId }),
          ...(params.category ? { category: params.category } : {}),
          ...(params.severity && params.severity !== 'all'
            ? { severity: params.severity }
            : {}),
          ...(params.since ? { since: params.since } : {}),
          ...(params.until ? { until: params.until } : {}),
        },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('质量样本响应为空');
      }
      return qualitySamplesPageSchema.parse(data);
    },
    retry: false,
  });

export const overviewFailuresQuery = (
  params: {
    kind: 'job' | 'publication';
    since: string;
    until: string;
    repositoryId: string;
    reason: string;
    page: number;
  },
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: overviewKeys.failures(params.kind, JSON.stringify(params)),
    queryFn: async () => {
      const parsedRepoId =
        params.repositoryId.length > 0 && /^\d+$/.test(params.repositoryId)
          ? Number(params.repositoryId)
          : undefined;
      if (params.kind === 'publication') {
        const { data, error } =
          await failedCommentsApiReviewEffectivenessPublicationFailuresGet({
            client,
            query: {
              since: params.since,
              until: params.until,
              page: params.page,
              ...(parsedRepoId === undefined
                ? {}
                : { repository_id: parsedRepoId }),
            },
          });
        if (error !== undefined || data === undefined) {
          throw error ?? new Error('评论发布失败明细响应为空');
        }
        return failureDetailPageSchema.parse(data);
      }
      const { data, error } = await failuresApiReviewEffectivenessFailuresGet({
        client,
        query: {
          since: params.since,
          until: params.until,
          page: params.page,
          ...(parsedRepoId === undefined
            ? {}
            : { repository_id: parsedRepoId }),
          ...(params.reason ? { reason: params.reason } : {}),
        },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('失败评审明细响应为空');
      }
      return failureDetailPageSchema.parse(data);
    },
    retry: false,
  });
