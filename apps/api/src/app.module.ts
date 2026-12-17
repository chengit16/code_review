import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { env } from './config/env';
import { AgentReviewModule } from './modules/agent-review/agent-review.module';
import { AgentSchemeModule } from './modules/agent-scheme/agent-scheme.module';
import { AuditEventService } from './modules/audit-event/application/audit-event.service';
import { AuditEventModule } from './modules/audit-event/audit-event.module';
import { AuthModule } from './modules/auth/auth.module';
import { HealthModule } from './modules/health/health.module';
import { NoteModule } from './modules/note/note.module';
import { ProblemDetailsExceptionFilter } from './pipeline/filters';
import { JwtAuthGuard, RolesGuard } from './pipeline/guards';
import { AUDIT_EVENT_SINK, AuditInterceptor } from './pipeline/interceptors';
import { ZodValidationPipe } from './pipeline/pipes';
import { MastraModule } from './platform/mastra';
import { PrismaModule } from './platform/prisma';

@Module({
  imports: [
    ThrottlerModule.forRoot([
      { ttl: env.THROTTLE_TTL_MS, limit: env.THROTTLE_LIMIT },
    ]),
    LoggerModule.forRoot({
      pinoHttp: {
        // traceId 贯穿：优先复用上游 x-request-id，否则生成并回写响应头
        genReqId: (req, res) => {
          const existing = req.headers['x-request-id'];
          const id =
            typeof existing === 'string' && existing ? existing : randomUUID();
          res.setHeader('X-Request-Id', id);
          return id;
        },
        level: env.LOG_LEVEL,
        customProps: (req) => {
          const user = (req as { user?: { sub?: string } }).user;
          return user?.sub ? { userId: user.sub } : {};
        },
        // SEC-3：凭据与令牌不落日志
        redact: {
          paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'req.headers["x-csrf-token"]',
            'req.headers["x-internal-token"]',
            'res.headers["set-cookie"]',
            'req.body.password',
            'req.body.refreshToken',
            'req.body.apiKey',
            '*.password',
            '*.token',
            '*.accessToken',
            '*.refreshToken',
            '*.apiKey',
            '*.apiKeyCiphertext',
            '*.gitlabToken',
          ],
          censor: '[REDACTED]',
        },
        ...(env.LOG_PRETTY
          ? {
              transport: {
                target: 'pino-pretty',
                options: {
                  singleLine: true,
                  colorize: true,
                  translateTime: 'SYS:HH:MM:ss',
                  ignore: 'pid,hostname',
                },
              },
            }
          : {}),
        autoLogging:
          env.NODE_ENV === 'test'
            ? false
            : {
                // 探针流量不产生请求日志
                ignore: (req) =>
                  req.url === '/healthz' || req.url === '/readyz',
              },
      },
    }),
    PrismaModule,
    MastraModule,
    AuthModule,
    HealthModule,
    NoteModule,
    AgentSchemeModule,
    AgentReviewModule,
    AuditEventModule,
  ],
  providers: [
    { provide: AUDIT_EVENT_SINK, useExisting: AuditEventService },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: ProblemDetailsExceptionFilter },
  ],
})
export class AppModule {}
