import { z } from 'zod';

export const reviewIssueItemSchema = z
  .object({
    id: z.coerce.number(),
    repository_name: z.string().nullish(),
    path: z
      .string()
      .nullish()
      .transform((v) => v ?? ''),
    title: z.string().nullish(),
    summary: z.string().nullish(),
    content: z.string().nullish(),
    severity: z.string().nullish(),
    status: z
      .string()
      .nullish()
      .transform((v) => v ?? 'open'),
    occurrence_count: z.number().nullish(),
    last_author: z.string().nullish(),
    updated_at: z.string().nullish(),
  })
  .passthrough();

export const reviewIssuesListResponseSchema = z
  .object({
    items: z.array(reviewIssueItemSchema).default([]),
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
    status_counts: z.record(z.string(), z.number()).nullish(),
    counts: z.record(z.string(), z.number()).nullish(),
  })
  .passthrough();

export type ReviewIssueItem = z.infer<typeof reviewIssueItemSchema>;
