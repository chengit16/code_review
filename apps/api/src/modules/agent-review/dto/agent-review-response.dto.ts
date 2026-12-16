import {
  FINDING_SEVERITIES,
  REVIEW_RUN_MODES,
  REVIEW_RUN_STATUSES,
} from '@ocr/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const agentReviewFindingResponseSchema = z.object({
  id: z.string(),
  runId: z.string(),
  filePath: z.string(),
  lineStart: z.number().int().nullable(),
  lineEnd: z.number().int().nullable(),
  severity: z.enum(FINDING_SEVERITIES),
  category: z.string(),
  title: z.string(),
  description: z.string(),
  suggestion: z.string().nullable(),
  confidence: z.number(),
  createdAt: z.iso.datetime(),
});

export const agentReviewRunResponseSchema = z.object({
  id: z.string(),
  schemeId: z.string(),
  repositoryPath: z.string(),
  mrIid: z.number().int().nullable(),
  commitSha: z.string(),
  sourceBranch: z.string().nullable(),
  targetBranch: z.string().nullable(),
  diffContent: z.string(),
  mode: z.enum(REVIEW_RUN_MODES),
  status: z.enum(REVIEW_RUN_STATUSES),
  legacyJobId: z.string().nullable(),
  summary: z.string().nullable(),
  errorMessage: z.string().nullable(),
  modelUsed: z.string().nullable(),
  promptTokens: z.number().int().nullable(),
  completionTokens: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  publicationStatus: z.string(),
  publicationMessage: z.string().nullable(),
  publishedAt: z.iso.datetime().nullable(),
  workerId: z.string().nullable(),
  leaseExpiresAt: z.iso.datetime().nullable(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  findingCount: z.number().int(),
});

export class AgentReviewRunResponseDto extends createZodDto(
  agentReviewRunResponseSchema,
) {}

export const agentReviewDetailResponseSchema =
  agentReviewRunResponseSchema.extend({
    findings: z.array(agentReviewFindingResponseSchema),
  });

export class AgentReviewDetailResponseDto extends createZodDto(
  agentReviewDetailResponseSchema,
) {}

export const agentReviewPageResponseSchema = z.object({
  items: z.array(agentReviewRunResponseSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});

export class AgentReviewPageResponseDto extends createZodDto(
  agentReviewPageResponseSchema,
) {}

export const agentReviewMetricsResponseSchema = z.object({
  totalRuns: z.number().int(),
  shadowRuns: z.number().int(),
  primaryRuns: z.number().int(),
  queuedRuns: z.number().int(),
  runningRuns: z.number().int(),
  succeededRuns: z.number().int(),
  failedRuns: z.number().int(),
  successRate: z.number(),
  avgDurationMs: z.number().int().nullable(),
  totalFindings: z.number().int(),
  avgFindingsPerRun: z.number(),
  totalPromptTokens: z.number().int(),
  totalCompletionTokens: z.number().int(),
});

export class AgentReviewMetricsResponseDto extends createZodDto(
  agentReviewMetricsResponseSchema,
) {}
