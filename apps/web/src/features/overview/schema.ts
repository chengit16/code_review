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

export const overviewRepositoryOptionSchema = z
  .object({
    id: z.coerce.number(),
    name: z.string(),
  })
  .passthrough();

export const overviewRepositoryListSchema = z.array(
  overviewRepositoryOptionSchema,
);

const ratioSchema = z.object({
  numerator: z.number().default(0),
  denominator: z.number().default(0),
});

const qualityCountsSchema = z.object({
  total: z.number().default(0),
  helpful: z.number().default(0),
  false_positive: z.number().default(0),
  ignored: z.number().default(0),
  unmarked: z.number().default(0),
});

const severityCountsSchema = z.object({
  critical: z.number().default(0),
  high: z.number().default(0),
  medium: z.number().default(0),
  low: z.number().default(0),
  unclassified: z.number().default(0),
});

export const effectivenessSnapshotSchema = z
  .object({
    days: z.number().default(7),
    summary: z
      .object({
        reviews: z.number().default(0),
        failed_reviews: z.number().default(0),
        generated: z.number().default(0),
        published: z.number().default(0),
        feedback_marked: z.number().default(0),
        false_positive: z.number().default(0),
      })
      .passthrough()
      .optional(),
    quality: z
      .object({
        summary: qualityCountsSchema,
        pending_severity: severityCountsSchema.optional(),
        trend: z
          .array(qualityCountsSchema.extend({ day: z.string() }))
          .default([]),
        categories: z
          .array(qualityCountsSchema.extend({ name: z.string() }))
          .default([]),
        projects: z
          .array(
            qualityCountsSchema.extend({
              id: z.coerce.number(),
              name: z.string(),
            }),
          )
          .default([]),
        unavailable_sources: z.number().default(0),
      })
      .passthrough()
      .optional(),
    dashboard: z
      .object({
        current: z.object({
          completion: ratioSchema,
          publication: ratioSchema,
          helpful: ratioSchema,
          feedback: ratioSchema,
          coverage: ratioSchema,
        }),
        previous: z.object({
          completion: ratioSchema,
          publication: ratioSchema,
          helpful: ratioSchema,
          feedback: ratioSchema,
          coverage: ratioSchema,
        }),
        coverage: z
          .object({
            covered: z.number().default(0),
            pending: z.number().default(0),
            waived: z.number().default(0),
            unknown_jobs: z.number().default(0),
          })
          .optional(),
        failures: z
          .array(
            z.object({
              key: z.string(),
              label: z.string(),
              count: z.number().default(0),
            }),
          )
          .default([]),
        publication_counts: z.record(z.string(), z.number()).optional(),
        trend: z
          .array(
            z.object({
              day: z.string(),
              queued: z.number().default(0),
              completed: z.number().default(0),
              findings: z.number().default(0),
              tokens: z.number().default(0),
              unknown_runs: z.number().default(0),
            }),
          )
          .default([]),
        timings: z
          .array(
            z.object({
              key: z.string(),
              samples: z.number().default(0),
              p50: z.number().nullable().default(null),
              p90: z.number().nullable().default(null),
            }),
          )
          .default([]),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export type EffectivenessSnapshot = z.infer<typeof effectivenessSnapshotSchema>;

export const qualitySampleItemSchema = z
  .object({
    finding_id: z.string(),
    job_id: z.coerce.number(),
    repository_id: z.coerce.number().optional(),
    repository_name: z.string().default(''),
    source_attempt: z.number().default(1),
    revision: z.number().default(0),
    category: z.string().default(''),
    severity: z.string().default('unclassified'),
    path: z.string().default(''),
    excerpt: z.string().default(''),
    feedback: z.string().default('unmarked'),
  })
  .passthrough();

export const qualitySamplesPageSchema = z.object({
  items: z.array(qualitySampleItemSchema).default([]),
  total: z.number().default(0),
  page: z.number().default(1),
  page_size: z.number().default(10),
});

export const failureDetailPageSchema = z.object({
  total: z.number().default(0),
  items: z
    .array(
      z
        .object({
          id: z.coerce.number(),
          repository_name: z.string().optional(),
          finished_at: z.string().optional(),
          label: z.string().optional(),
          job_id: z.coerce.number().optional(),
          attempt_number: z.number().optional(),
          comment_index: z.number().optional(),
          created_at: z.string().optional(),
        })
        .passthrough(),
    )
    .default([]),
});
