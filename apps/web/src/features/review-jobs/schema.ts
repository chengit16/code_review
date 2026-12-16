import { z } from 'zod';

export const legacyJobSummarySchema = z
  .object({
    id: z.coerce.number(),
    repository_name: z.string().optional(),
    repo_name: z.string().optional(),
    project_path: z.string().optional(),
    mr_iid: z.number().nullable().optional(),
    commit_sha: z.string().optional(),
    commit_author: z.string().nullable().optional(),
    list_status: z.string().nullable().optional(),
    effective_status: z.string().nullable().optional(),
    status: z.string().optional(),
    gate_decision: z.string().nullable().optional(),
    failure_summary: z.string().nullable().optional(),
    created_at: z.string().optional(),
  })
  .passthrough();

export const legacyJobListSchema = z.array(legacyJobSummarySchema);

export type LegacyJobSummary = z.infer<typeof legacyJobSummarySchema>;
