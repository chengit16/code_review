import { z } from 'zod';

export const premergeReviewItemSchema = z
  .object({
    id: z.coerce.number(),
    repository_id: z.coerce.number().nullish(),
    repository_name: z.string().nullish(),
    mr_iid: z.number().nullish(),
    title: z.string().nullish(),
    status: z.string().nullish(),
    gate_decision: z.string().nullish(),
    source_branch: z.string().nullish(),
    target_branch: z.string().nullish(),
    head_sha: z.string().nullish(),
    created_at: z.string().nullish(),
    updated_at: z.string().nullish(),
  })
  .passthrough();

export const premergeReviewListSchema = z.array(premergeReviewItemSchema);

export type PremergeReviewItem = z.infer<typeof premergeReviewItemSchema>;
