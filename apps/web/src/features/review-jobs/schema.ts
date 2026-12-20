import { z } from 'zod';

const flexBool = z
  .union([z.boolean(), z.number()])
  .transform(Boolean)
  .nullish();

export const legacyJobItemSchema = z
  .object({
    id: z.coerce.number(),
    repository_id: z.coerce.number().nullish(),
    repository_name: z.string().nullish(),
    repo_name: z.string().nullish(),
    project_path: z.string().nullish(),
    commit_sha: z.string().nullish(),
    commit_author: z.string().nullish(),
    mr_iid: z.number().nullish(),
    mr_title: z.string().nullish(),
    source: z.string().nullish(),
    source_branch: z.string().nullish(),
    target_branch: z.string().nullish(),
    status: z.string().nullish(),
    list_status: z.string().nullish(),
    effective_status: z.string().nullish(),
    gate_decision: z.string().nullish(),
    notification_status: z.string().nullish(),
    delivery_status: z.string().nullish(),
    active_recovery_id: z.number().nullish(),
    cancel_requested: flexBool,
    superseded: flexBool,
    mr_state: z.string().nullish(),
    highest_severity: z.string().nullish(),
    attempts: z.coerce
      .number()
      .nullish()
      .transform((v) => v ?? 1),
    finding_count: z.number().nullish(),
    pending_feedback_count: z.number().nullish(),
    open_issue_count: z.number().nullish(),
    feedback_summary: z
      .object({
        available: flexBool,
        total: z.number().nullish(),
        unmarked: z.number().nullish(),
        helpful: z.number().nullish(),
        false_positive: z.number().nullish(),
        ignored: z.number().nullish(),
      })
      .passthrough()
      .nullish(),
    issue_summary: z
      .object({
        available: flexBool,
        finding_count: z.number().nullish(),
        coverage_complete: flexBool,
        coverage_limited: flexBool,
        no_findings: flexBool,
        highest_severity: z.string().nullish(),
        open_count: z.number().nullish(),
      })
      .passthrough()
      .nullish(),
    created_at: z.string().nullish(),
    finished_at: z.string().nullish(),
    error_message: z.string().nullish(),
  })
  .passthrough();

export type LegacyJobItem = z.infer<typeof legacyJobItemSchema>;

export const initialCumulativeUsageSchema = z.object({
  known_costs: z
    .array(z.object({ currency: z.enum(['CNY', 'USD']), total: z.string() }))
    .optional(),
  known_tokens: z
    .object({
      input_tokens: z.number(),
      output_tokens: z.number(),
      total_tokens: z.number(),
    })
    .nullish(),
  cost_complete: z.boolean(),
});

export const legacyJobListSchema = z.array(legacyJobItemSchema);

export const taskSearchPageSchema = z
  .object({
    items: z.array(legacyJobItemSchema).default([]),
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
      .transform((v) => v ?? 25),
    status_counts: z.record(z.string(), z.number()).nullish(),
    counts: z.record(z.string(), z.number()).nullish(),
    feedback_counts: z.record(z.string(), z.number()).nullish(),
    gate_blocked_count: z.number().nullish(),
  })
  .passthrough();

export type TaskSearchPage = z.infer<typeof taskSearchPageSchema>;
