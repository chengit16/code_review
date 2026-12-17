import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  globalRuleRevisionsApiReviewRulesGlobalRevisionsGet,
  listRepositoriesApiRepositoriesGet,
  listReviewRulesApiReviewRulesGet,
  listRulePreviewsApiRepositoriesRepositoryIdRulePreviewsGet,
  repositoryRuleRevisionsApiReviewRulesRepositoriesRepositoryIdRevisionsGet,
} from '@/lib/legacy-api-client';
import { reviewRulesKeys } from './keys';

export const reviewRulesOverviewQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewRulesKeys.list(),
    queryFn: async () => {
      const { data, error } = await listReviewRulesApiReviewRulesGet({
        client,
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('评审规则列表响应为空');
      }
      const raw: unknown = data;
      if (Array.isArray(raw)) {
        const list = raw as Array<Record<string, unknown>>;
        const globalItem = list.find(
          (item) => item.scope === 'global' || item.repository_id == null,
        );
        return {
          global:
            globalItem?.content ??
            globalItem?.rule_document ??
            globalItem?.document ??
            globalItem ??
            {},
          repositories: list.filter((item) => item.repository_id != null),
        } as Record<string, unknown>;
      }
      return raw as Record<string, unknown>;
    },
    retry: false,
  });

export const reviewRulesRepositoriesQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewRulesKeys.repositories(),
    queryFn: async () => {
      const { data, error } = await listRepositoriesApiRepositoriesGet({
        client,
      });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data
        .filter(
          (item): item is { id: number; name: string } =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as Record<string, unknown>).id === 'number' &&
            typeof (item as Record<string, unknown>).name === 'string',
        )
        .map((item) => ({ id: item.id, name: item.name }));
    },
    staleTime: 60_000,
    retry: false,
  });

export const reviewRuleRevisionsQuery = (
  repositoryId: number | null,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewRulesKeys.revisions(
      repositoryId === null ? 'global' : String(repositoryId),
    ),
    queryFn: async () => {
      const { data, error } =
        repositoryId === null
          ? await globalRuleRevisionsApiReviewRulesGlobalRevisionsGet({
              client,
            })
          : await repositoryRuleRevisionsApiReviewRulesRepositoriesRepositoryIdRevisionsGet(
              {
                client,
                path: { repository_id: repositoryId },
              },
            );
      if (error !== undefined || !Array.isArray(data)) return [];
      return data as Array<Record<string, unknown>>;
    },
    retry: false,
  });

export const reviewRulePreviewsQuery = (
  repositoryId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewRulesKeys.previews(repositoryId),
    queryFn: async () => {
      const { data, error } =
        await listRulePreviewsApiRepositoriesRepositoryIdRulePreviewsGet({
          client,
          path: { repository_id: repositoryId },
        });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data as Array<Record<string, unknown>>;
    },
    refetchInterval: 5_000,
    retry: false,
  });
