import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** 笔记 id 路径参数：非 UUID 直接 400。 */
export const noteIdParamSchema = z.object({
  id: z.uuid(),
});

export class NoteIdParamDto extends createZodDto(noteIdParamSchema) {}
