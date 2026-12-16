import { randomUUID } from 'node:crypto';
import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  Inject,
  Injectable,
  Logger,
  type NestInterceptor,
  Optional,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { type Observable, tap } from 'rxjs';
import type { AccessPrincipal } from '../../modules/auth/domain/token-service';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const AUDIT_EVENT_SINK = Symbol('AUDIT_EVENT_SINK');

export interface AuditEventPayload {
  requestId: string;
  actorId: string | null;
  method: string;
  path: string;
  statusCode: number;
  ip: string | null;
  durationMs: number;
}

export interface AuditEventSink {
  record(payload: AuditEventPayload): Promise<unknown>;
}

type AuditedRequest = Request & {
  id?: string;
  user?: AccessPrincipal;
};

/**
 * 通用审计拦截器：记录所有写操作及鉴权拒绝（401/403）的结构化元数据，不记录请求体明文；
 * 注入持久化 Sink 时异步写入 v2.audit_events（写库失败不阻断业务请求）。
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(
    @Optional()
    @Inject(AUDIT_EVENT_SINK)
    private readonly sink?: AuditEventSink,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (process.env.NODE_ENV === 'test' || context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const request = http.getRequest<AuditedRequest>();
    const response = http.getResponse<Response>();
    const startedAt = Date.now();

    const record = (statusCode: number): void => {
      if (
        !MUTATING_METHODS.has(request.method) &&
        statusCode !== 401 &&
        statusCode !== 403
      ) {
        return;
      }
      const headerId = request.headers['x-request-id'];
      const requestId =
        request.id ?? (typeof headerId === 'string' ? headerId : randomUUID());
      const payload: AuditEventPayload = {
        requestId,
        actorId: request.user?.sub ?? null,
        method: request.method,
        path: request.originalUrl || request.url,
        statusCode,
        ip: request.ip ?? null,
        durationMs: Date.now() - startedAt,
      };
      this.logger.log({ audit: true, ...payload });
      if (this.sink !== undefined) {
        void this.sink.record(payload).catch(() => {
          this.logger.warn({ auditPersistFailed: true, requestId });
        });
      }
    };

    return next.handle().pipe(
      tap({
        next: () => {
          record(response.statusCode);
        },
        error: (err: unknown) => {
          const statusCode =
            err instanceof HttpException
              ? err.getStatus()
              : ((err as { status?: number }).status ?? 500);
          record(statusCode);
        },
      }),
    );
  }
}
