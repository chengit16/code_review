import { z } from 'zod';

export const reviewFindingItemSchema = z
  .object({
    finding_id: z.string(),
    job_id: z.coerce.number(),
    repository_name: z.string().optional(),
    path: z.string().default(''),
    severity: z.string().nullable().optional(),
    category: z.string().nullable().optional(),
    summary: z.string().nullable().optional(),
    content: z.string().nullable().optional(),
    start_line: z.number().nullable().optional(),
    commit_author: z.string().nullable().optional(),
    handling: z.enum(['pending', 'handled']).default('pending'),
    feedback: z.string().nullable().optional(),
    source_attempt: z.number().optional(),
    revision: z.number().optional(),
  })
  .passthrough();

export const reviewFindingListResponseSchema = z.object({
  items: z.array(reviewFindingItemSchema).default([]),
  total: z.number().default(0),
  page: z.number().default(1),
  page_size: z.number().default(20),
});

export type ReviewFindingItem = z.infer<typeof reviewFindingItemSchema>;
export type ReviewFindingListResponse = z.infer<
  typeof reviewFindingListResponseSchema
>;
