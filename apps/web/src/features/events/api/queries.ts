import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  listRepositoriesApiRepositoriesGet,
  type SearchApiEventSearchGetData,
  searchApiEventSearchGet,
} from '@/lib/legacy-api-client';
import { eventsKeys } from './keys';

export type EventSearchParams = NonNullable<
  SearchApiEventSearchGetData['query']
>;

export const eventsSearchQuery = (
  query: EventSearchParams,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: [...eventsKeys.list(), JSON.stringify(query)] as const,
    queryFn: async () => {
      const { data, error } = await searchApiEventSearchGet({
        client,
        query,
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('事件检索响应为空');
      }
      const record = data as Record<string, unknown>;
      const items = Array.isArray(record.items)
        ? (record.items as Array<Record<string, unknown>>)
        : [];
      return {
        items,
        total: Number(record.total ?? items.length),
        page: Number(record.page ?? query.page ?? 1),
        page_size: Number(record.page_size ?? query.page_size ?? 25),
        status_counts: (record.status_counts ?? record.counts ?? {}) as Record<
          string,
          number
        >,
      };
    },
    refetchInterval: (state) => {
      const hasActive = state.state.data?.items.some((item) => {
        const s = String(item.status ?? '').toLowerCase();
        return s === 'queued' || s === 'running';
      });
      return hasActive ? 5_000 : 30_000;
    },
    retry: false,
  });

export const eventsRepositoriesQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: [...eventsKeys.all, 'repositories'] as const,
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
