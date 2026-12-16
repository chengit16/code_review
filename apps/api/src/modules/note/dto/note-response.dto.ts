import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const noteResponseSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export class NoteResponseDto extends createZodDto(noteResponseSchema) {}

export const notePageResponseSchema = z.object({
  items: z.array(noteResponseSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});

export class NotePageResponseDto extends createZodDto(notePageResponseSchema) {}
