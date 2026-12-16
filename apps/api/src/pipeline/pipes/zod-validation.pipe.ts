import {
  type ArgumentMetadata,
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';
import { createZodValidationPipe } from 'nestjs-zod';
import type { z } from 'zod';
import type { FieldError } from '@ocr/shared';

/** 携带 zod 字段级错误的 400 异常，由全局过滤器转为 Problem Details。 */
export class ZodValidationException extends BadRequestException {
  constructor(readonly fieldErrors: FieldError[]) {
    super({
      code: 'VALIDATION_FAILED',
      message: '请求参数无效',
      errors: fieldErrors,
    });
  }
}

const StrictZodPipe = createZodValidationPipe({
  strictSchemaDeclaration: true,
  createValidationException: (error) => {
    const issues = (error as z.ZodError).issues;
    return new ZodValidationException(
      issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    );
  },
});

/**
 * 全局 zod 校验管道：类参数必须是 createZodDto 声明的 DTO，否则 500。
 * 无运行时类型的参数（自定义装饰器、接口）直接放行，避免把装饰器参数误判成漏声明。
 * @example @Body() body: CreateNoteDto
 */
@Injectable()
export class ZodValidationPipe implements PipeTransform {
  private readonly inner = new StrictZodPipe();

  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    if (metadata.metatype === Object) return value;
    return this.inner.transform(value, metadata);
  }
}
