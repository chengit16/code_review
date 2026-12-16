import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';

type IndicatorEntry = {
  status?: unknown;
  responseTime?: unknown;
  message?: unknown;
  code?: unknown;
};

type HealthPayload = {
  status?: unknown;
  info?: Record<string, IndicatorEntry>;
  error?: Record<string, IndicatorEntry>;
  details?: Record<string, IndicatorEntry>;
};

/** 只保留状态与耗时：数据库地址、驱动错误码等信息不得出现在响应里。 */
function redact(
  bucket: Record<string, IndicatorEntry> | undefined,
): Record<string, IndicatorEntry> {
  if (bucket === undefined) return {};
  const entries = Object.entries(bucket).map(([key, value]) => {
    const status = typeof value.status === 'string' ? value.status : 'down';
    const base: IndicatorEntry = { status };
    if (typeof value.responseTime === 'number') {
      base.responseTime = value.responseTime;
    }
    if (status === 'down') base.message = 'check failed';
    return [key, base] as const;
  });
  return Object.fromEntries(entries);
}

/**
 * 健康检查专用出口：Terminus 的 503 负载保留 status/details 形状，
 * 但去掉 message/code 等可能泄露内部拓扑的字段。
 */
@Catch(ServiceUnavailableException)
export class HealthCheckExceptionFilter implements ExceptionFilter {
  catch(exception: ServiceUnavailableException, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const payload = exception.getResponse();

    if (typeof payload === 'string') {
      response.status(exception.getStatus()).json({ status: 'error' });
      return;
    }

    const body = payload as HealthPayload;
    response.status(exception.getStatus()).json({
      status: typeof body.status === 'string' ? body.status : 'error',
      info: redact(body.info),
      error: redact(body.error),
      details: redact(body.details),
    });
  }
}
