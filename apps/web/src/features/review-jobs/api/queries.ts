import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  getJobApiJobsJobIdGet,
  listJobsApiJobsGet,
} from '@/lib/legacy-api-client';
import { legacyJobListSchema } from '../schema';
import { reviewJobsKeys } from './keys';

export const reviewJobsListQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: reviewJobsKeys.list(),
    queryFn: async () => {
      const { data, error } = await listJobsApiJobsGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('评审任务列表响应为空');
      }
      return legacyJobListSchema.parse(data);
    },
    retry: false,
  });

export const reviewJobDetailQuery = (
  jobId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewJobsKeys.detail(jobId),
    queryFn: async () => {
      const { data, error } = await getJobApiJobsJobIdGet({
        client,
        path: { job_id: jobId },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('评审任务详情响应为空');
      }
      return data;
    },
    retry: false,
  });
