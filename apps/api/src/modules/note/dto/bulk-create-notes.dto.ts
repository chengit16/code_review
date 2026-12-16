import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { createNoteSchema } from './create-note.dto';

/** 批量创建：1~20 条，整批在一个事务里写入。 */
export const bulkCreateNotesSchema = z.object({
  items: z.array(createNoteSchema).min(1).max(20),
});

export type BulkCreateNotesInput = z.infer<typeof bulkCreateNotesSchema>;

/** 批量创建 DTO。 */
export class BulkCreateNotesDto extends createZodDto(bulkCreateNotesSchema) {}
