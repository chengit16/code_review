import { queryOptions } from '@tanstack/react-query';
import { apiClient, type Client } from '@/lib/api';
import { listNotes } from '@/lib/api-client';
import { noteKeys } from './keys';

export const noteListQuery = (client: Client = apiClient) =>
  queryOptions({
    queryKey: noteKeys.list(),
    queryFn: async () => {
      const { data, error } = await listNotes({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('笔记列表响应为空');
      }
      return data;
    },
    retry: false,
  });
