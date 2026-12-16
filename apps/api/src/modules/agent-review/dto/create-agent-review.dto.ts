import { REVIEW_RUN_MODES } from '@ocr/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const reviewContextFileSchema = z.object({
  path: z.string().trim().min(1, '文件路径不能为空').max(300),
  content: z.string().max(32_000),
});

export const createAgentReviewSchema = z.object({
  schemeId: z.string().uuid('方案 ID 必须为合法 UUID').optional(),
  repositoryPath: z.string().trim().min(1, '仓库路径不能为空').max(200),
  mrIid: z.coerce.number().int().positive().nullable().optional(),
  commitSha: z.string().trim().min(7, '提交 SHA 至少 7 位').max(64),
  sourceBranch: z.string().trim().max(120).nullable().optional(),
  targetBranch: z.string().trim().max(120).nullable().optional(),
  diffContent: z
    .string()
    .trim()
    .min(1, '待评审 Diff 内容不能为空')
    .max(200_000),
  reviewRulesText: z.string().trim().max(20_000).nullable().optional(),
  contextFiles: z.array(reviewContextFileSchema).max(12).optional(),
  mode: z.enum(REVIEW_RUN_MODES).default('SHADOW'),
  legacyJobId: z.string().trim().max(120).nullable().optional(),
});

export class CreateAgentReviewDto extends createZodDto(
  createAgentReviewSchema,
) {}
