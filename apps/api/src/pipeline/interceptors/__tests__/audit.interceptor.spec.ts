import {
  type CallHandler,
  type ExecutionContext,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuditInterceptor } from '../audit.interceptor';

function createHttpContext(options: {
  method: string;
  url?: string;
  statusCode?: number;
  userId?: string;
  requestId?: string;
}): ExecutionContext {
  const request = {
    method: options.method,
    url: options.url ?? '/api/v1/notes',
    originalUrl: options.url ?? '/api/v1/notes',
    ip: '127.0.0.1',
    id: options.requestId ?? 'req-123',
    headers: {},
    user: options.userId === undefined ? undefined : { sub: options.userId },
  };
  const response = { statusCode: options.statusCode ?? 200 };
  return {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
}

describe('AuditInterceptor', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('records structured audit log on mutating requests', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const logSpy = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const interceptor = new AuditInterceptor();
    const ctx = createHttpContext({
      method: 'POST',
      statusCode: 201,
      userId: 'user-1',
    });
    const next: CallHandler = { handle: () => of({ id: 'note-1' }) };

    await lastValueFrom(interceptor.intercept(ctx, next));

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy.mock.calls[0]?.[0]).toMatchObject({
      audit: true,
      requestId: 'req-123',
      actorId: 'user-1',
      method: 'POST',
      path: '/api/v1/notes',
      statusCode: 201,
      ip: '127.0.0.1',
    });
  });

  it('records structured audit log on 401/403 rejections even for GET', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const logSpy = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const interceptor = new AuditInterceptor();
    const ctx = createHttpContext({ method: 'GET', url: '/api/v1/admin' });
    const next: CallHandler = {
      handle: () => throwError(() => new ForbiddenException('forbidden')),
    };

    await expect(
      lastValueFrom(interceptor.intercept(ctx, next)),
    ).rejects.toThrow('forbidden');

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy.mock.calls[0]?.[0]).toMatchObject({
      audit: true,
      method: 'GET',
      path: '/api/v1/admin',
      statusCode: 403,
      actorId: null,
    });
  });

  it('skips non-mutating 200 GET requests', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const logSpy = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const interceptor = new AuditInterceptor();
    const ctx = createHttpContext({ method: 'GET', statusCode: 200 });
    const next: CallHandler = { handle: () => of([]) };

    await lastValueFrom(interceptor.intercept(ctx, next));

    expect(logSpy).not.toHaveBeenCalled();
  });

  it('persists audit payload to optional sink without failing request on sink error', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const recordMock = vi.fn().mockRejectedValueOnce(new Error('db down'));
    const interceptor = new AuditInterceptor({ record: recordMock });
    const ctx = createHttpContext({
      method: 'DELETE',
      url: '/api/v1/agent-schemes/1',
      statusCode: 204,
      userId: 'admin-1',
    });
    const next: CallHandler = { handle: () => of(undefined) };

    await expect(
      lastValueFrom(interceptor.intercept(ctx, next)),
    ).resolves.toBeUndefined();
    expect(recordMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'DELETE',
        path: '/api/v1/agent-schemes/1',
        statusCode: 204,
        actorId: 'admin-1',
      }),
    );
  });
});
