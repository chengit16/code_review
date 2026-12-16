import { queryOptions } from '@tanstack/react-query';
import { apiClient, type Client } from '@/lib/api';
import { listAgentSchemes } from '@/lib/api-client';
import { agentSchemeKeys } from './keys';

export const agentSchemeListQuery = (client: Client = apiClient) =>
  queryOptions({
    queryKey: agentSchemeKeys.list(),
    queryFn: async () => {
      const { data, error } = await listAgentSchemes({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('评审方案列表响应为空');
      }
      return data;
    },
    retry: false,
  });
