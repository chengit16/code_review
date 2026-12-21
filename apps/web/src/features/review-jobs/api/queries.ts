import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  comparisonApiJobsJobIdComparisonGet,
  deliveriesApiJobsJobIdRecoveryDeliveriesGet,
  getEligibilityApiJobsJobIdRecoveryEligibilityGet,
  getJobApiJobsJobIdGet,
  historyApiJobsJobIdRecoveriesGet,
  listBackfillsApiMrBackfillsGet,
  listJobsApiJobsGet,
  listRepositoriesApiRepositoriesGet,
  type TaskNeighborsApiJobsJobIdNeighborsGetData,
  type TaskSearchApiTaskSearchGetData,
  taskNeighborsApiJobsJobIdNeighborsGet,
  taskSearchApiTaskSearchGet,
} from '@/lib/legacy-api-client';
import { legacyJobListSchema, taskSearchPageSchema } from '../schema';
import { reviewJobsKeys } from './keys';

export type TaskSearchQueryParams = NonNullable<
  TaskSearchApiTaskSearchGetData['query']
>;

export type TaskNeighborsQueryParams = NonNullable<
  TaskNeighborsApiJobsJobIdNeighborsGetData['query']
>;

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

export const reviewJobsSearchQuery = (
  query: TaskSearchQueryParams,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewJobsKeys.search(JSON.stringify(query)),
    queryFn: async () => {
      const { data, error } = await taskSearchApiTaskSearchGet({
        client,
        query,
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('任务检索响应为空');
      }
      return taskSearchPageSchema.parse(data);
    },
    refetchInterval: (state) => {
      const hasActive = state.state.data?.items.some((item) => {
        const s = (
          item.list_status ??
          item.effective_status ??
          item.status ??
          ''
        ).toLowerCase();
        return (
          s === 'queued' ||
          s === 'running' ||
          s === 'recovering' ||
          Boolean(item.active_recovery_id)
        );
      });
      return hasActive ? 5_000 : 30_000;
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
    refetchInterval: (state) => {
      const record = state.state.data as Record<string, unknown> | undefined;
      const status = String(record?.status ?? '').toLowerCase();
      return status === 'queued' ||
        status === 'running' ||
        record?.active_recovery_id
        ? 5_000
        : 30_000;
    },
    retry: false,
  });

export const reviewJobNeighborsQuery = (
  jobId: number,
  filterQuery: TaskNeighborsQueryParams,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewJobsKeys.neighbors(jobId, JSON.stringify(filterQuery)),
    queryFn: async () => {
      const { data, error } = await taskNeighborsApiJobsJobIdNeighborsGet({
        client,
        path: { job_id: jobId },
        query: filterQuery,
      });
      if (error !== undefined || data === undefined) {
        return { previous_id: null, next_id: null };
      }
      const record = data as {
        previous_id?: number | null;
        next_id?: number | null;
      };
      return {
        previous_id: record.previous_id ?? null,
        next_id: record.next_id ?? null,
      };
    },
    retry: false,
  });

export const reviewJobRecoveryEligibilityQuery = (
  jobId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewJobsKeys.recoveryEligibility(jobId),
    queryFn: async () => {
      const { data, error } =
        await getEligibilityApiJobsJobIdRecoveryEligibilityGet({
          client,
          path: { job_id: jobId },
        });
      if (error !== undefined || data === undefined) return null;
      return data as Record<string, unknown>;
    },
    retry: false,
  });

export const reviewJobRecoveriesQuery = (
  jobId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewJobsKeys.recoveries(jobId),
    queryFn: async () => {
      const { data, error } = await historyApiJobsJobIdRecoveriesGet({
        client,
        path: { job_id: jobId },
      });
      if (error !== undefined || data === undefined) return [];
      const payload = data as
        | { items?: Array<Record<string, unknown>> }
        | Array<Record<string, unknown>>;
      return Array.isArray(payload) ? payload : (payload.items ?? []);
    },
    retry: false,
  });

export const reviewJobRecoveryDeliveriesQuery = (
  jobId: number,
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewJobsKeys.recoveryDeliveries(jobId),
    queryFn: async () => {
      const { data, error } = await deliveriesApiJobsJobIdRecoveryDeliveriesGet(
        {
          client,
          path: { job_id: jobId },
        },
      );
      if (error !== undefined || data === undefined) return [];
      const payload = data as
        | { items?: Array<Record<string, unknown>> }
        | Array<Record<string, unknown>>;
      return Array.isArray(payload) ? payload : (payload.items ?? []);
    },
    retry: false,
  });

export const reviewJobComparisonQuery = (
  jobId: number,
  params: {
    before: number;
    after: number;
    otherJobId?: number;
  },
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewJobsKeys.comparison(jobId, JSON.stringify(params)),
    queryFn: async () => {
      const { data, error } = await comparisonApiJobsJobIdComparisonGet({
        client,
        path: { job_id: jobId },
        query: {
          before: params.before,
          after: params.after,
          ...(params.otherJobId === undefined
            ? {}
            : { other_job_id: params.otherJobId }),
        },
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('任务对比响应为空');
      }
      return data as Record<string, unknown>;
    },
    retry: false,
  });

export const reviewJobsRepositoriesQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: reviewJobsKeys.repositories(),
    queryFn: async () => {
      const { data, error } = await listRepositoriesApiRepositoriesGet({
        client,
      });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data
        .filter(
          (
            item,
          ): item is { id: number; name: string; enabled?: boolean | number } =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as Record<string, unknown>).id === 'number' &&
            typeof (item as Record<string, unknown>).name === 'string',
        )
        .map((item) => ({
          id: item.id,
          name: item.name,
          ...(item.enabled === undefined ? {} : { enabled: item.enabled }),
        }));
    },
    staleTime: 60_000,
    retry: false,
  });

export const mrBackfillsListQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: reviewJobsKeys.backfills(),
    queryFn: async () => {
      const { data, error } = await listBackfillsApiMrBackfillsGet({ client });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data as Array<Record<string, unknown>>;
    },
    refetchInterval: 10_000,
    retry: false,
  });
