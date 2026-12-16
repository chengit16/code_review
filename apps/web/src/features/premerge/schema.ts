import { z } from 'zod';

export const premergeReviewItemSchema = z
  .object({
    id: z.number(),
    repository_id: z.number().optional(),
    repository_name: z.string().optional(),
    mr_iid: z.number().nullable().optional(),
    title: z.string().nullable().optional(),
    status: z.string().optional(),
    gate_decision: z.string().nullable().optional(),
    source_branch: z.string().nullable().optional(),
    target_branch: z.string().nullable().optional(),
    head_sha: z.string().nullable().optional(),
    created_at: z.string().nullable().optional(),
    updated_at: z.string().nullable().optional(),
  })
  .passthrough();

export const premergeReviewListSchema = z.array(premergeReviewItemSchema);

export type PremergeReviewItem = z.infer<typeof premergeReviewItemSchema>;
