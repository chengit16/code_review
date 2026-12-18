import { queryOptions } from '@tanstack/react-query';
import { apiClient, type Client } from '@/lib/api';
import {
  getAgentReviewMetrics,
  listAgentReviews,
  listAgentSchemes,
} from '@/lib/api-client';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  getCheckApiAgentCapabilitiesChecksCheckIdGet,
  getEvolutionDashboardApiAgentEvolutionDashboardGet,
  getEvolutionRunDetailApiAgentEvolutionRunsRunIdGet,
  getEvolutionRunsApiAgentEvolutionRunsGet,
  getEvolutionSamplesApiAgentEvolutionSamplesGet,
  getShadowSettingsApiAgentShadowSettingsGet,
  listModelProfilesApiModelProfilesGet,
  listRepositoriesApiRepositoriesGet,
  readCatalogApiAgentCapabilitiesGet,
  trialsApiAgentCapabilitiesSchemesSchemeIdTrialsGet,
} from '@/lib/legacy-api-client';
import { agentCenterKeys } from './keys';

export const agentCatalogQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: agentCenterKeys.catalog(),
    queryFn: async () => {
      const { data, error } = await readCatalogApiAgentCapabilitiesGet({
        client,
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('自建 Agent 能力目录响应为空');
      }
      return data as unknown as Record<string, unknown>;
    },
    retry: false,
  });

export const agentShadowSettingsQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: agentCenterKeys.shadowSettings(),
    queryFn: async () => {
      const { data, error } = await getShadowSettingsApiAgentShadowSettingsGet({
        client,
      });
      if (error !== undefined || data === undefined) return null;
      return data as unknown as Record<string, unknown>;
    },
    retry: false,
  });

export const agentSchemeTrialsQuery = (
  schemeId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: agentCenterKeys.schemeTrials(schemeId),
    queryFn: async () => {
      const { data, error } =
        await trialsApiAgentCapabilitiesSchemesSchemeIdTrialsGet({
          client,
          path: { scheme_id: schemeId },
        });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data as unknown as Array<Record<string, unknown>>;
    },
    retry: false,
  });

export const agentEvolutionDashboardQuery = (
  days = 30,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: agentCenterKeys.evolutionDashboard(days),
    queryFn: async () => {
      const { data, error } =
        await getEvolutionDashboardApiAgentEvolutionDashboardGet({
          client,
          query: { days },
        });
      if (error !== undefined || data === undefined) return null;
      return data as unknown as Record<string, unknown>;
    },
    retry: false,
  });

export const agentEvolutionRunsQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: agentCenterKeys.evolutionRuns(),
    queryFn: async () => {
      const { data, error } = await getEvolutionRunsApiAgentEvolutionRunsGet({
        client,
      });
      if (error !== undefined || data === undefined) return [];
      const raw: unknown = data;
      if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
      const items = (raw as Record<string, unknown>).items;
      return Array.isArray(items)
        ? (items as Array<Record<string, unknown>>)
        : [];
    },
    retry: false,
  });

export const agentEvolutionRunDetailQuery = (
  runId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: agentCenterKeys.evolutionRunDetail(runId),
    queryFn: async () => {
      const { data, error } =
        await getEvolutionRunDetailApiAgentEvolutionRunsRunIdGet({
          client,
          path: { run_id: runId },
        });
      if (error !== undefined || data === undefined) return null;
      return data as unknown as Record<string, unknown>;
    },
    retry: false,
  });

export const agentEvolutionSamplesQuery = (
  status: string,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: agentCenterKeys.evolutionSamples(status),
    queryFn: async () => {
      const { data, error } =
        await getEvolutionSamplesApiAgentEvolutionSamplesGet({
          client,
          query: status
            ? {
                generalization_status: status as
                  | 'generalizable'
                  | 'pending_observation'
                  | 'ignored',
              }
            : {},
        });
      if (error !== undefined || data === undefined) return [];
      const raw: unknown = data;
      if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
      const items = (raw as Record<string, unknown>).items;
      return Array.isArray(items)
        ? (items as Array<Record<string, unknown>>)
        : [];
    },
    retry: false,
  });

export const agentModelProfilesQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: agentCenterKeys.modelProfiles(),
    queryFn: async () => {
      const { data, error } = await listModelProfilesApiModelProfilesGet({
        client,
      });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data as Array<Record<string, unknown>>;
    },
    staleTime: 60_000,
    retry: false,
  });

export const agentCapabilityCheckQuery = (
  checkId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: agentCenterKeys.capabilityCheck(checkId),
    queryFn: async () => {
      const { data, error } =
        await getCheckApiAgentCapabilitiesChecksCheckIdGet({
          client,
          path: { check_id: checkId },
        });
      if (error !== undefined || !data) return null;
      return data as unknown as Record<string, unknown>;
    },
    refetchInterval: (state) => {
      const st = String(
        (state.state.data as Record<string, unknown> | undefined)?.status ?? '',
      );
      return st === 'queued' || st === 'running' || !st ? 2_000 : false;
    },
    retry: false,
  });

export const agentRepositoriesQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: agentCenterKeys.repositories(),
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

export const agentMastraMetricsQuery = (client: Client = apiClient) =>
  queryOptions({
    queryKey: agentCenterKeys.mastraMetrics(),
    queryFn: async () => {
      const { data, error } = await getAgentReviewMetrics({ client });
      if (error !== undefined || data === undefined) return null;
      return data;
    },
    retry: false,
  });

export const agentMastraReviewsQuery = (client: Client = apiClient) =>
  queryOptions({
    queryKey: agentCenterKeys.mastraReviews(),
    queryFn: async () => {
      const { data, error } = await listAgentReviews({
        client,
        query: { page: 1, pageSize: 10 },
      });
      if (error !== undefined || data === undefined) return [];
      return data.items;
    },
    retry: false,
  });

export const agentMastraSchemesQuery = (client: Client = apiClient) =>
  queryOptions({
    queryKey: agentCenterKeys.mastraSchemes(),
    queryFn: async () => {
      const { data, error } = await listAgentSchemes({
        client,
        query: { page: 1, pageSize: 20 },
      });
      if (error !== undefined || data === undefined) return [];
      return data.items;
    },
    retry: false,
  });
