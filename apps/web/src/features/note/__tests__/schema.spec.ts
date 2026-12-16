import { describe, expect, it } from 'vitest';
import { noteFormSchema } from '../schema';

describe('笔记表单', () => {
  it('去除标题空白并拒绝空标题', () => {
    expect(noteFormSchema.parse({ title: ' 标题 ' }).title).toBe('标题');
    expect(noteFormSchema.safeParse({ title: ' ' }).success).toBe(false);
  });
});
