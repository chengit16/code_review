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
    title: z.string().default(''),
    kind: z.string().optional(),
    module: z.string().optional(),
    priority: z.string().optional(),
    status: z.string().default('open'),
    created_at: z.string().optional(),
  })
  .passthrough();

export const feedbackListResponseSchema = z
  .object({
    items: z.array(feedbackIssueItemSchema).default([]),
    total: z.number().default(0),
    page: z.number().default(1),
    page_size: z.number().default(20),
    status_counts: z.record(z.string(), z.number()).optional(),
    counts: z.record(z.string(), z.number()).optional(),
  })
  .passthrough();

export const feedbackSummaryItemSchema = z
  .object({
    repository_name: z.string().optional(),
    helpful: z.number().default(0),
    false_positive: z.number().default(0),
    ignored: z.number().default(0),
    total: z.number().optional(),
  })
  .passthrough();

export const feedbackSummaryListSchema = z.array(feedbackSummaryItemSchema);
