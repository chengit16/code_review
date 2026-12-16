import { z } from 'zod';

export const webhookEventItemSchema = z
  .object({
    id: z.number(),
    repository_id: z.number().nullable().optional(),
    repository_name: z.string().nullable().optional(),
    event_type: z.string().nullable().optional(),
    status: z.string().nullable().optional(),
    delivery_id: z.string().nullable().optional(),
    branch: z.string().nullable().optional(),
    commit_sha: z.string().nullable().optional(),
    error_message: z.string().nullable().optional(),
    created_at: z.string().nullable().optional(),
  })
  .passthrough();

export const webhookEventListSchema = z.array(webhookEventItemSchema);

export type WebhookEventItem = z.infer<typeof webhookEventItemSchema>;
