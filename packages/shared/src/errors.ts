/** 应用错误码：稳定标识，供前端与日志消费。 */
export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'PAYLOAD_TOO_LARGE',
  'RATE_LIMITED',
  'INTERNAL',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** 业务错误：由过滤器统一转换成 Problem Details。 */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }

  static unauthorized(message = '未认证'): AppError {
    return new AppError('UNAUTHORIZED', message, 401);
  }

  static forbidden(message = '无权限'): AppError {
    return new AppError('FORBIDDEN', message, 403);
  }

  static notFound(message = '资源不存在'): AppError {
    return new AppError('NOT_FOUND', message, 404);
  }

  static conflict(message = '资源冲突'): AppError {
    return new AppError('CONFLICT', message, 409);
  }
}
