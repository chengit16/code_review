import { z } from 'zod';

export const FEEDBACK_KINDS = ['bug', 'optimization', 'feature'] as const;
export const FEEDBACK_MODULES = [
  '评审任务',
  '评审发现',
  '飞书通知',
  '项目配置',
  '其他',
] as const;
export const FEEDBACK_PRIORITIES = ['P0', 'P1', 'P2', 'P3'] as const;

export const createFeedbackFormSchema = z.object({
  title: z.string().trim().min(2, '反馈标题至少 2 个字符').max(120),
  description: z.string().trim().min(5, '反馈描述至少 5 个字符').max(4000),
  kind: z.enum(FEEDBACK_KINDS),
  module: z.enum(FEEDBACK_MODULES),
  priority: z.enum(FEEDBACK_PRIORITIES),
});

export const feedbackIssueItemSchema = z
  .object({
    id: z.coerce.number(),
    title: z
      .string()
      .nullish()
      .transform((v) => v ?? ''),
    kind: z.string().nullish(),
    module: z.string().nullish(),
    priority: z.string().nullish(),
    status: z
      .string()
      .nullish()
      .transform((v) => v ?? 'open'),
    created_at: z.string().nullish(),
  })
  .passthrough();

export const feedbackListResponseSchema = z
  .object({
    items: z.array(feedbackIssueItemSchema).default([]),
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

export const feedbackSummaryItemSchema = z
  .object({
    repository_name: z.string().nullish(),
    helpful: z
      .number()
      .nullish()
      .transform((v) => v ?? 0),
    false_positive: z
      .number()
      .nullish()
      .transform((v) => v ?? 0),
    ignored: z
      .number()
      .nullish()
      .transform((v) => v ?? 0),
    total: z.number().nullish(),
  })
  .passthrough();

export const feedbackSummaryListSchema = z.array(feedbackSummaryItemSchema);
