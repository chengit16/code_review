import { z } from 'zod';

export const repositoryItemSchema = z
  .object({
    id: z.coerce.number(),
    name: z.string().default(''),
    gitlab_project_path: z.string().nullable().optional(),
    repo_url: z.string().nullable().optional(),
    default_branch: z.string().nullable().optional(),
    webhook_url: z.string().nullable().optional(),
    enabled: z.boolean().optional(),
    is_active: z.boolean().optional(),
    model_profile_name: z.string().nullable().optional(),
    notification_target_name: z.string().nullable().optional(),
  })
  .passthrough();

export const repositoryListSchema = z.array(repositoryItemSchema);

export type RepositoryItem = z.infer<typeof repositoryItemSchema>;
