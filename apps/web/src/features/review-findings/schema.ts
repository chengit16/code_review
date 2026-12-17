import { z } from 'zod';

export const reviewFindingItemSchema = z
  .object({
    finding_id: z.string(),
    job_id: z.coerce.number(),
    repository_name: z.string().nullish(),
    path: z
      .string()
      .nullish()
      .transform((v) => v ?? ''),
    severity: z.string().nullish(),
    category: z.string().nullish(),
    excerpt: z.string().nullish(),
    summary: z.string().nullish(),
    content: z.string().nullish(),
    start_line: z.number().nullish(),
    commit_author: z.string().nullish(),
    handling: z
      .string()
      .nullish()
      .transform((v) => v ?? 'pending'),
    feedback: z.string().nullish(),
    source_attempt: z.number().nullish(),
    revision: z.number().nullish(),
  })
  .passthrough();

export const reviewFindingListResponseSchema = z
  .object({
    items: z.array(reviewFindingItemSchema).default([]),
    total: z
      .number()
      .nullish()
      .transform((v) => v ?? 0),
    page: z
      .number()
      .nullish()
      .transform((v) => v ?? 1),
    page_size: z
      .number()
      .nullish()
      .transform((v) => v ?? 20),
  })
  .passthrough();

export type ReviewFindingItem = z.infer<typeof reviewFindingItemSchema>;
export type ReviewFindingListResponse = z.infer<
  typeof reviewFindingListResponseSchema
>;
