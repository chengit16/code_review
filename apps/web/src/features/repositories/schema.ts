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
