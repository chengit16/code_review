import { randomUUID } from 'node:crypto';
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppError, type FieldError, type ProblemDetails } from '@ocr/shared';

/** RFC 9457 标准成员 title：标准 HTTP 短语，人类可读细节放 detail。 */
const HTTP_TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  413: 'Payload Too Large',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

/** 无负载错误码的异常（限流、体积、鉴权）按状态补稳定错误码。 */
const CODES_BY_STATUS: Record<number, string> = {
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  413: 'PAYLOAD_TOO_LARGE',
  429: 'RATE_LIMITED',
};

function isFieldError(value: unknown): value is FieldError {
  if (value === null || typeof value !== 'object') return false;
  const item = value as { path?: unknown; message?: unknown };
  return typeof item.path === 'string' && typeof item.message === 'string';
}

/**
 * 全局唯一错误出口：所有失败响应输出 application/problem+json。
 * 业务错误码取异常负载里的 code；500 不透出内部异常细节。
 */
@Catch()
export class ProblemDetailsExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const isHttpException = exception instanceof HttpException;
    const isAppError = exception instanceof AppError;
    let status = isAppError
      ? exception.status
      : isHttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    const payload = isHttpException ? exception.getResponse() : undefined;

    let code: string | undefined;
    let detail: string | undefined;
    let errors: FieldError[] | undefined;

    if (isAppError) {
      code = exception.code;
      detail = exception.message;
    } else if (isHttpException) {
      if (typeof payload === 'string') {
        detail = payload;
      } else if (payload !== null && typeof payload === 'object') {
        const body = payload as {
          code?: unknown;
          message?: unknown;
          errors?: unknown;
        };
        if (typeof body.code === 'string') code = body.code;
        if (typeof body.message === 'string') detail = body.message;
        if (Array.isArray(body.errors)) {
          const parsed = body.errors.filter(isFieldError);
          if (parsed.length > 0) errors = parsed;
        }
      }
    }

    const prismaCode = (exception as { code?: unknown }).code;
    if (!isAppError && !isHttpException && prismaCode === 'P2002') {
      status = HttpStatus.CONFLICT;
      code = 'CONFLICT';
      detail = '资源已存在';
    } else if (!isAppError && !isHttpException && prismaCode === 'P2025') {
      status = HttpStatus.NOT_FOUND;
      code = 'NOT_FOUND';
      detail = '资源不存在';
    }

    if (code === undefined) code = CODES_BY_STATUS[status];

    const traceId =
      (request as Request & { id?: string }).id ??
      (request.headers['x-request-id'] as string | undefined) ??
      randomUUID();

    if (status >= 500) {
      this.logger.error({
        traceId,
        method: request.method,
        path: request.url,
        status,
        err: exception instanceof Error ? exception.stack : String(exception),
      });
    }

    const body: ProblemDetails = {
      type: 'about:blank',
      title: HTTP_TITLES[status] ?? 'Error',
      status,
      ...(detail === undefined ? {} : { detail }),
      ...(code === undefined ? {} : { code }),
      ...(errors === undefined ? {} : { errors }),
      instance: request.url,
    };

    response
      .status(status)
      .type('application/problem+json')
      .header('X-Request-Id', traceId)
      .json(body);
  }
}
