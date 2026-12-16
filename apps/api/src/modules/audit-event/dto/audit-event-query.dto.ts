import { pageQuerySchema } from '@ocr/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const auditEventQuerySchema = pageQuerySchema.extend({
  actorId: z.string().trim().max(120).optional(),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(),
});

export class AuditEventQueryDto extends createZodDto(auditEventQuerySchema) {}
