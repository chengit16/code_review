import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** 创建笔记入参：标题必填，正文可选。 */
export const createNoteSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().max(5000).default(''),
});

export type CreateNoteInput = z.infer<typeof createNoteSchema>;

/** 创建笔记 DTO：校验、类型与 OpenAPI schema 的同一来源。 */
export class CreateNoteDto extends createZodDto(createNoteSchema) {}
