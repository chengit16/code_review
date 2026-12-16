import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import { listEventsApiEventsGet } from '@/lib/legacy-api-client';
import { webhookEventListSchema } from '../schema';
import { eventsKeys } from './keys';

export const eventsListQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: eventsKeys.list(),
    queryFn: async () => {
      const { data, error } = await listEventsApiEventsGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('事件列表响应为空');
      }
      return webhookEventListSchema.parse(data);
    },
    retry: false,
  });
