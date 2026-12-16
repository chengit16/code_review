import type { ArgumentMetadata } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { CreateNoteDto } from '../../../modules/note/dto/create-note.dto';
import {
  ZodValidationException,
  ZodValidationPipe,
} from '../zod-validation.pipe';

const metadata = { type: 'body', metatype: CreateNoteDto } as ArgumentMetadata;
const pipe = new ZodValidationPipe();

describe('ZodValidationPipe', () => {
  it('rejects invalid DTO with field errors', () => {
    try {
      pipe.transform({ title: '' }, metadata);
      throw new Error('应当抛出 ZodValidationException');
    } catch (error) {
      expect(error).toBeInstanceOf(ZodValidationException);
      const fieldErrors = (error as ZodValidationException).fieldErrors;
      expect(fieldErrors).toHaveLength(1);
      expect(fieldErrors[0]?.path).toBe('title');
    }
  });

  it('无运行时类型的参数（自定义装饰器）直接放行', () => {
    expect(
      pipe.transform({ sub: 'u' }, {
        type: 'custom',
        metatype: Object,
      } as ArgumentMetadata),
    ).toEqual({ sub: 'u' });
  });

  it('未声明 DTO 的类参数仍然 500，避免静默放行', () => {
    expect(() =>
      pipe.transform({}, {
        type: 'body',
        metatype: class NotADto {},
      } as ArgumentMetadata),
    ).toThrow();
  });

  it('strips unknown fields and applies defaults', () => {
    const parsed = pipe.transform(
      { title: ' 标题 ', extra: 'drop-me' },
      metadata,
    ) as { title: string; body: string; extra?: string };
    expect(parsed).toEqual({ title: '标题', body: '' });
  });
});
