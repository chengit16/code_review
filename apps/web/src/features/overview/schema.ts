import { z } from 'zod';

export const legacyHealthSchema = z.object({
  status: z.string().default('unknown'),
  auth_mode: z.string().default('unknown'),
  ldap_enabled: z.boolean().optional(),
  worker: z.string().default('unknown'),
});

export type LegacyHealth = z.infer<typeof legacyHealthSchema>;

const recentJobSchema = z
  .object({
    id: z.coerce.number(),
    repository_name: z.string().optional(),
    repo_name: z.string().optional(),
    project_path: z.string().optional(),
    commit_sha: z.string().optional(),
    mr_iid: z.number().nullable().optional(),
    list_status: z.string().nullable().optional(),
    effective_status: z.string().nullable().optional(),
    status: z.string().optional(),
    gate_decision: z.string().nullable().optional(),
    created_at: z.string().optional(),
  })
  .passthrough();

export const overviewSchema = z.object({
  summary: z.object({
    repositories: z.number().default(0),
    queued: z.number().default(0),
    running: z.number().default(0),
    complete: z.number().default(0),
    attention: z.number().default(0),
    historical_failed: z.number().default(0),
    notification_failed: z.number().default(0),
    total: z.number().default(0),
  }),
  todo: z
    .object({
      events_attention: z.number().default(0),
      premerge_failed: z.number().default(0),
      premerge_partial: z.number().default(0),
    })
    .default({ events_attention: 0, premerge_failed: 0, premerge_partial: 0 }),
  issue_todo: z
    .object({
      open_count: z.number().default(0),
      severity_counts: z
        .object({
          critical: z.number().default(0),
          high: z.number().default(0),
          medium: z.number().default(0),
          low: z.number().default(0),
          unclassified: z.number().default(0),
        })
        .optional(),
    })
    .optional(),
  activity: z
    .object({
      queued: z.number().default(0),
      running: z.number().default(0),
      total: z.number().default(0),
    })
    .optional(),
  recent: z.array(recentJobSchema).default([]),
});

export type OverviewData = z.infer<typeof overviewSchema>;
