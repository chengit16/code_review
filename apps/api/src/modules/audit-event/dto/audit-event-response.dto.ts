import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const auditEventResponseSchema = z.object({
  id: z.string(),
  requestId: z.string(),
  actorId: z.string().nullable(),
  method: z.string(),
  path: z.string(),
  statusCode: z.number().int(),
  ip: z.string().nullable(),
  durationMs: z.number().int(),
  createdAt: z.iso.datetime(),
});

export class AuditEventResponseDto extends createZodDto(
  auditEventResponseSchema,
) {}

export const auditEventPageResponseSchema = z.object({
  items: z.array(auditEventResponseSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});

export class AuditEventPageResponseDto extends createZodDto(
  auditEventPageResponseSchema,
) {}
