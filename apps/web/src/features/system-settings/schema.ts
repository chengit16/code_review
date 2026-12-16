import { z } from 'zod';

export const modelProfileSchema = z
  .object({
    id: z.coerce.number(),
    name: z.string().default(''),
    provider: z.string().optional(),
    model: z.string().optional(),
    base_url: z.string().nullable().optional(),
    reasoning_effort: z.string().nullable().optional(),
    is_active: z.boolean().optional(),
    active: z.boolean().optional(),
  })
  .passthrough();

export const notificationTargetSchema = z
  .object({
    id: z.coerce.number(),
    name: z.string().default(''),
    kind: z.string().optional(),
    channel: z.string().optional(),
    enabled: z.boolean().optional(),
    is_default: z.boolean().optional(),
  })
  .passthrough();

export const reviewRuleSchema = z
  .object({
    id: z.coerce.number().optional(),
    repository_id: z.number().nullable().optional(),
    repository_name: z.string().nullable().optional(),
    updated_at: z.string().nullable().optional(),
    content: z.unknown(),
  })
  .passthrough();

export const modelProfileListSchema = z.array(modelProfileSchema);
export const notificationTargetListSchema = z.array(notificationTargetSchema);
export const reviewRuleListSchema = z.array(reviewRuleSchema);
