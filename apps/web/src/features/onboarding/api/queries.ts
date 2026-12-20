import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  effectiveApiRepositoriesRepositoryIdEffectiveConfigurationGet,
  listConnectionChecksApiConnectionChecksGet,
  listModelProfilesApiModelProfilesGet,
  listRepositoriesApiRepositoriesGet,
} from '@/lib/legacy-api-client';

const repositoriesSchema = z.array(
  z.object({
    id: z.number(),
    name: z.string(),
    target_branch: z.string().nullish(),
    target_branches: z.array(z.string()).nullish(),
    enabled: z.union([z.boolean(), z.number()]).nullish(),
    feishu_target_id: z.number().nullish(),
    notification_target_id: z.number().nullish(),
    has_feishu_webhook: z.boolean().nullish(),
    last_webhook_at: z.string().nullish(),
  }),
);

const checksSchema = z.array(
  z.object({
    id: z.number(),
    kind: z.string(),
    status: z.string(),
    config_current: z.boolean().nullish(),
    repository_id: z.number().nullish(),
    model_profile_id: z.number().nullish(),
    notification_target_id: z.number().nullish(),
  }),
);

const effectiveSchema = z.object({
  model: z.object({
    id: z.number().nullable(),
    name: z.string().nullish(),
    source: z.string(),
    complete: z.boolean(),
  }),
  latest_job: z.object({ id: z.number(), status: z.string() }).nullish(),
});

export const onboardingRepositoriesQuery = queryOptions({
  queryKey: ['onboarding', 'repositories'],
  queryFn: async ({ signal }) => {
    const { data, error } = await listRepositoriesApiRepositoriesGet({
      client: legacyApiClient,
      signal,
    });
    if (error !== undefined) throw error;
    return repositoriesSchema.parse(data);
  },
  retry: false,
});

export const onboardingModelsQuery = queryOptions({
  queryKey: ['onboarding', 'models'],
  queryFn: async ({ signal }) => {
    const { data, error } = await listModelProfilesApiModelProfilesGet({
      client: legacyApiClient,
      signal,
    });
    if (error !== undefined) throw error;
    return z.array(z.unknown()).parse(data).length;
  },
  retry: false,
});

export const onboardingChecksQuery = queryOptions({
  queryKey: ['onboarding', 'checks'],
  queryFn: async ({ signal }) => {
    const { data, error } = await listConnectionChecksApiConnectionChecksGet({
      client: legacyApiClient,
      signal,
    });
    if (error !== undefined) throw error;
    return checksSchema.parse(data);
  },
  refetchInterval: 5000,
  retry: false,
});

export function onboardingEffectiveQuery(repositoryId: number | undefined) {
  return queryOptions({
    queryKey: ['onboarding', 'effective-configuration', repositoryId],
    enabled: repositoryId !== undefined,
    queryFn: async ({ signal }) => {
      if (repositoryId === undefined) throw new Error('请先选择项目');
      const { data, error } =
        await effectiveApiRepositoriesRepositoryIdEffectiveConfigurationGet({
          client: legacyApiClient,
          path: { repository_id: repositoryId },
          signal,
        });
      if (error !== undefined) throw error;
      return effectiveSchema.parse(data);
    },
    retry: false,
  });
}
