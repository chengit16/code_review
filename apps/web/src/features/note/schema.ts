import { z } from 'zod';

/** 新建笔记表单：与服务端 DTO 保持同一套长度约束。 */
export const noteFormSchema = z.object({
  title: z.string().trim().min(1, '标题不能为空').max(120, '标题最多 120 字'),
});

export type NoteFormInput = z.infer<typeof noteFormSchema>;
