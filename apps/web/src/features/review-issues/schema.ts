import { z } from 'zod';

export const reviewIssueItemSchema = z
  .object({
    id: z.coerce.number(),
    repository_name: z.string().nullable().optional(),
    path: z.string().default(''),
    title: z.string().nullable().optional(),
    summary: z.string().nullable().optional(),
    severity: z.string().nullable().optional(),
    status: z.string().default('open'),
    occurrence_count: z.number().optional(),
    last_author: z.string().nullable().optional(),
    updated_at: z.string().nullable().optional(),
  })
  .passthrough();

export const reviewIssuesListResponseSchema = z
  .object({
    items: z.array(reviewIssueItemSchema).default([]),
    total: z.number().default(0),
    page: z.number().default(1),
    page_size: z.number().default(20),
    status_counts: z.record(z.string(), z.number()).optional(),
    counts: z.record(z.string(), z.number()).optional(),
  })
  .passthrough();

export type ReviewIssueItem = z.infer<typeof reviewIssueItemSchema>;
