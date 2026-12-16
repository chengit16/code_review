import { z } from 'zod';

/** 单字段校验错误：path 为点分字段路径。 */
export const fieldErrorSchema = z.object({
  path: z.string(),
  message: z.string(),
});

export type FieldError = z.infer<typeof fieldErrorSchema>;

/** RFC 9457 问题详情：所有错误响应的唯一形状。 */
export const problemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  instance: z.string().optional(),
  code: z.string().optional(),
  errors: z.array(fieldErrorSchema).optional(),
});

export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

/** 构造 Problem Details，保证必填字段齐全。 */
export function toProblemDetails(input: {
  status: number;
  title: string;
  detail?: string;
  instance?: string;
  code?: string;
  errors?: FieldError[];
}): ProblemDetails {
  return {
    type: 'about:blank',
    title: input.title,
    status: input.status,
    ...(input.detail === undefined ? {} : { detail: input.detail }),
    ...(input.instance === undefined ? {} : { instance: input.instance }),
    ...(input.code === undefined ? {} : { code: input.code }),
    ...(input.errors === undefined ? {} : { errors: input.errors }),
  };
}
