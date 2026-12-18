import { z } from 'zod';

const flexBool = z
  .union([z.boolean(), z.number()])
  .transform(Boolean)
  .nullish();

export const repositoryItemSchema = z
  .object({
    id: z.coerce.number(),
    name: z
      .string()
      .nullish()
      .transform((v) => v ?? ''),
    gitlab_project_path: z.string().nullish(),
    repo_url: z.string().nullish(),
    default_branch: z.string().nullish(),
    target_branch: z.string().nullish(),
    target_branches: z.array(z.string()).nullish(),
    webhook_url: z.string().nullish(),
    enabled: flexBool,
    is_active: flexBool,
    model_profile_id: z.number().nullish(),
    model_profile_name: z.string().nullish(),
    notification_target_id: z.number().nullish(),
    notification_target_name: z.string().nullish(),
  })
  .passthrough();

export const repositoryListSchema = z.array(repositoryItemSchema);

export type RepositoryItem = z.infer<typeof repositoryItemSchema>;

export const repositoryDiscoverySessionSchema = z.object({
  id: z.number().int().positive(),
  session_id: z.string().min(1),
});

export const repositoryDiscoveryResultSchema = z.object({
  status: z.string(),
  error: z.string().nullish(),
  result: z.unknown(),
});

export const discoveredRepositorySchema = z.object({
  name: z.string().min(1),
  project_id: z.number().int().positive(),
  gitlab_url: z.url({ protocol: /^https$/ }),
  path_with_namespace: z.string().min(1),
  target_branch: z.string(),
});

export const repositoryBranchesSchema = z.object({
  items: z.array(z.object({ name: z.string().min(1) })),
  next_page: z.number().int().positive().nullable(),
});

export const repositoryConnectionSchema = z.object({
  remote_url: z
    .string()
    .trim()
    .pipe(z.url({ protocol: /^https$/ })),
  gitlab_token: z.string().trim().min(1),
});
