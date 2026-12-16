import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const agentReviewIdParamSchema = z.object({
  id: z.string().uuid('评审任务 ID 必须为合法 UUID'),
});

export class AgentReviewIdParamDto extends createZodDto(
  agentReviewIdParamSchema,
) {}
