import {
  type ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import type { TokenService } from '../../../modules/auth/domain/token-service';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { ROLES_KEY } from '../../decorators/roles.decorator';
import { CsrfGuard } from '../csrf.guard';
import { JwtAuthGuard } from '../jwt-auth.guard';
import { RolesGuard } from '../roles.guard';

function contextWith(
  request: Partial<Request>,
  handler: (...args: never[]) => void = () => undefined,
): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => handler,
    getClass: () => class TestController {},
  } as unknown as ExecutionContext;
}

const tokens = {
  issue: async () => ({
    accessToken: 'a',
    refreshToken: 'r',
    refreshMaxAgeMs: 1,
  }),
  verifyAccess: (token: string) =>
    token === 'good' ? { sub: 'user-1', role: 'USER' as const } : null,
  verifyRefresh: () => null,
} as unknown as TokenService;

describe('JwtAuthGuard', () => {
  const guard = new JwtAuthGuard(new Reflector(), tokens);

  it('@Public 路由直接放行', async () => {
    const handler = (): void => undefined;
    Reflect.defineMetadata(IS_PUBLIC_KEY, true, handler);
    await expect(guard.canActivate(contextWith({}, handler))).resolves.toBe(
      true,
    );
  });

  it('缺少或非法令牌返回 401 Problem Details 码', async () => {
    await expect(
      guard.canActivate(contextWith({ headers: {} })),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      guard.canActivate(
        contextWith({ headers: { authorization: 'Bearer bad' } }),
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('合法令牌把主体挂到 request.user', async () => {
    const request: Partial<Request> & { user?: unknown } = {
      headers: { authorization: 'Bearer good' },
    };
    await expect(guard.canActivate(contextWith(request))).resolves.toBe(true);
    expect(request.user).toEqual({ sub: 'user-1', role: 'USER' });
  });

  it('合法内部旁路令牌放行并挂载 worker 管理员身份', async () => {
    const bridgeGuard = new JwtAuthGuard(new Reflector(), tokens, {
      internalShadowToken: 'internal-secret-token-0001',
    });
    const request: Partial<Request> & { user?: unknown } = {
      headers: { 'x-internal-token': 'internal-secret-token-0001' },
    };
    await expect(bridgeGuard.canActivate(contextWith(request))).resolves.toBe(
      true,
    );
    expect(request.user).toEqual({
      sub: 'internal-python-worker',
      role: 'ADMIN',
    });
  });

  it('混合过渡期经存量 /api/auth/me 校验 Session Cookie 并映射角色', async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ username: 'alice', role: 'admin' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;

    const bridgeGuard = new JwtAuthGuard(new Reflector(), tokens, {
      legacyApiBaseUrl: 'http://127.0.0.1:8781',
      fetchImpl: fakeFetch,
    });
    const request: Partial<Request> & { user?: unknown } = {
      headers: { cookie: 'ocr_session=valid-cookie' },
    };
    await expect(bridgeGuard.canActivate(contextWith(request))).resolves.toBe(
      true,
    );
    expect(request.user).toEqual({ sub: 'legacy:alice', role: 'ADMIN' });
  });
});

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());

  it('未声明 @Roles 时只看登录态', () => {
    expect(guard.canActivate(contextWith({}))).toBe(true);
  });

  it('角色不足返回 403', () => {
    const handler = (): void => undefined;
    Reflect.defineMetadata(ROLES_KEY, ['ADMIN'], handler);
    const context = contextWith(
      { user: { sub: 'u', role: 'USER' } } as unknown as Partial<Request>,
      handler,
    );
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('角色匹配放行', () => {
    const handler = (): void => undefined;
    Reflect.defineMetadata(ROLES_KEY, ['ADMIN'], handler);
    const context = contextWith(
      { user: { sub: 'u', role: 'ADMIN' } } as unknown as Partial<Request>,
      handler,
    );
    expect(guard.canActivate(context)).toBe(true);
  });
});

describe('CsrfGuard', () => {
  const guard = new CsrfGuard();

  it('cookie 与请求头一致时放行', () => {
    const context = contextWith({
      headers: { cookie: 'cs_csrf=abc', 'x-csrf-token': 'abc' },
    } as unknown as Partial<Request>);
    expect(guard.canActivate(context)).toBe(true);
  });

  it('缺失或不一致返回 403', () => {
    expect(() =>
      guard.canActivate(
        contextWith({
          headers: { cookie: 'cs_csrf=abc' },
        } as unknown as Partial<Request>),
      ),
    ).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(
        contextWith({
          headers: { cookie: 'cs_csrf=abc', 'x-csrf-token': 'def' },
        } as unknown as Partial<Request>),
      ),
    ).toThrow(ForbiddenException);
  });
});
