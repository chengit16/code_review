import { z } from 'zod';

export const legacyJobItemSchema = z
  .object({
    id: z.coerce.number(),
    repository_id: z.coerce.number().optional(),
    repository_name: z.string().optional(),
    repo_name: z.string().optional(),
    project_path: z.string().optional(),
    commit_sha: z.string().optional(),
    commit_author: z.string().nullable().optional(),
    mr_iid: z.number().nullable().optional(),
    mr_title: z.string().nullable().optional(),
    source: z.string().nullable().optional(),
    source_branch: z.string().nullable().optional(),
    target_branch: z.string().nullable().optional(),
    status: z.string().optional(),
    list_status: z.string().nullable().optional(),
    effective_status: z.string().nullable().optional(),
    gate_decision: z.string().nullable().optional(),
    notification_status: z.string().nullable().optional(),
    delivery_status: z.string().nullable().optional(),
    active_recovery_id: z.number().nullable().optional(),
    cancel_requested: z.boolean().optional(),
    superseded: z.boolean().optional(),
    mr_state: z.string().nullable().optional(),
    highest_severity: z.string().nullable().optional(),
    attempts: z.number().default(1),
    finding_count: z.number().optional(),
    pending_feedback_count: z.number().optional(),
    open_issue_count: z.number().optional(),
    created_at: z.string().optional(),
    finished_at: z.string().nullable().optional(),
    error_message: z.string().nullable().optional(),
  })
  .passthrough();

export type LegacyJobItem = z.infer<typeof legacyJobItemSchema>;

export const legacyJobListSchema = z.array(legacyJobItemSchema);

export const taskSearchPageSchema = z
  .object({
    items: z.array(legacyJobItemSchema).default([]),
    total: z.number().default(0),
    page: z.number().default(1),
    page_size: z.number().default(25),
    status_counts: z.record(z.string(), z.number()).optional(),
    counts: z.record(z.string(), z.number()).optional(),
    feedback_counts: z.record(z.string(), z.number()).optional(),
    gate_blocked_count: z.number().optional(),
  })
  .passthrough();

export type TaskSearchPage = z.infer<typeof taskSearchPageSchema>;
