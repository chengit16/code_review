import {
  pageQuerySchema,
  REVIEW_RUN_MODES,
  REVIEW_RUN_STATUSES,
} from '@ocr/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const agentReviewQuerySchema = pageQuerySchema.extend({
  status: z.enum(REVIEW_RUN_STATUSES).optional(),
  mode: z.enum(REVIEW_RUN_MODES).optional(),
  repositoryPath: z.string().trim().max(200).optional(),
});

export class AgentReviewQueryDto extends createZodDto(agentReviewQuerySchema) {}
