import type { OpenAPIObject } from '@nestjs/swagger';
import { z } from 'zod';
import { problemDetailsSchema } from '@ocr/shared';

const HTTP_METHODS = [
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'head',
  'options',
] as const;

/**
 * 把 Problem Details 错误契约注册进 OpenAPI：schema 进 components，
 * 所有操作的 default 响应引用之，前端 codegen 得到统一错误类型。
 * @param document - Swagger 生成的 OpenAPI 文档，原地修改。
 * @returns 同一份文档，便于链式调用。
 */
export function applyProblemDetailsContract(
  document: OpenAPIObject,
): OpenAPIObject {
  document.components ??= {};
  document.components.schemas ??= {};
  document.components.schemas.ProblemDetails = z.toJSONSchema(
    problemDetailsSchema,
  ) as Record<string, unknown>;

  const paths = document.paths ?? {};
  for (const pathItem of Object.values(paths)) {
    if (pathItem === null || typeof pathItem !== 'object') continue;
    for (const method of HTTP_METHODS) {
      const operation = (pathItem as Record<string, unknown>)[method];
      if (operation === null || operation === undefined) continue;
      if (typeof operation !== 'object') continue;
      const op = operation as Record<string, unknown>;
      const responses = (op.responses ?? {}) as Record<string, unknown>;
      op.responses = responses;
      if (responses.default !== undefined) continue;
      responses.default = {
        description: '错误响应',
        content: {
          'application/problem+json': {
            schema: { $ref: '#/components/schemas/ProblemDetails' },
          },
        },
      };
    }
  }

  return document;
}
