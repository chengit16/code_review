import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const agentSchemeIdParamSchema = z.object({
  id: z.string().uuid('方案 ID 必须为合法 UUID'),
});

export class AgentSchemeIdParamDto extends createZodDto(
  agentSchemeIdParamSchema,
) {}
