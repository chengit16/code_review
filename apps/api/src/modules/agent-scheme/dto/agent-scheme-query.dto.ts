import { pageQuerySchema } from '@ocr/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const agentSchemeQuerySchema = pageQuerySchema.extend({
  onlyActive: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
});

export class AgentSchemeQueryDto extends createZodDto(agentSchemeQuerySchema) {}
