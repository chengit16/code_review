import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { env } from '../../config/env';
import {
  type AccessPrincipal,
  TOKEN_SERVICE,
  type TokenService,
} from '../../modules/auth/domain/token-service';
import { safeEqual } from '../cookies';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

export const AUTH_BRIDGE_OPTIONS = Symbol('AUTH_BRIDGE_OPTIONS');

export interface AuthBridgeOptions {
  legacyApiBaseUrl?: string | undefined;
  internalShadowToken?: string | undefined;
  fetchImpl?: typeof fetch;
}

/**
 * 默认拒绝守卫：
 * 1. @Public 路由放行；
 * 2. 内部旁路令牌（x-internal-token）供存量 Python Worker 触发影子评审；
 * 3. 标准 Bearer JWT access token；
 * 4. 混合过渡期：配置 LEGACY_API_BASE_URL 时，经存量 /api/auth/me 校验浏览器 Session Cookie。
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly legacyApiBaseUrl: string | undefined;
  private readonly internalShadowToken: string | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
    @Optional() @Inject(AUTH_BRIDGE_OPTIONS) options?: AuthBridgeOptions,
  ) {
    this.legacyApiBaseUrl = (
      options?.legacyApiBaseUrl ?? env.LEGACY_API_BASE_URL
    )?.replace(/\/+$/, '');
    this.internalShadowToken =
      options?.internalShadowToken ?? env.INTERNAL_SHADOW_TOKEN;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AccessPrincipal }>();

    const internalHeader = request.headers['x-internal-token'];
    if (
      typeof internalHeader === 'string' &&
      internalHeader.length > 0 &&
      this.internalShadowToken !== undefined &&
      safeEqual(internalHeader, this.internalShadowToken)
    ) {
      request.user = { sub: 'internal-python-worker', role: 'ADMIN' };
      return true;
    }

    const header = request.headers.authorization;
    const token =
      typeof header === 'string' && header.startsWith('Bearer ')
        ? header.slice('Bearer '.length)
        : undefined;

    if (token !== undefined && token !== '') {
      const principal = this.tokens.verifyAccess(token);
      if (principal === null) {
        throw new UnauthorizedException({
          code: 'UNAUTHORIZED',
          message: '访问令牌无效或已过期',
        });
      }
      request.user = principal;
      return true;
    }

    if (
      this.legacyApiBaseUrl !== undefined &&
      typeof request.headers.cookie === 'string' &&
      request.headers.cookie.length > 0
    ) {
      const bridged = await this.verifyLegacySession(request.headers.cookie);
      if (bridged !== null) {
        request.user = bridged;
        return true;
      }
    }

    throw new UnauthorizedException({
      code: 'UNAUTHORIZED',
      message: '缺少访问令牌',
    });
  }

  private async verifyLegacySession(
    cookie: string,
  ): Promise<AccessPrincipal | null> {
    if (this.legacyApiBaseUrl === undefined) return null;
    try {
      const response = await this.fetchImpl(
        `${this.legacyApiBaseUrl}/api/auth/me`,
        {
          method: 'GET',
          headers: { cookie, accept: 'application/json' },
          signal: AbortSignal.timeout(2_000),
        },
      );
      if (!response.ok) return null;
      const body = (await response.json()) as {
        id?: string | number;
        username?: string;
        role?: string;
      };
      const subject =
        body.username ?? (body.id === undefined ? 'session' : String(body.id));
      return {
        sub: `legacy:${subject}`,
        role: body.role === 'admin' ? 'ADMIN' : 'USER',
      };
    } catch {
      return null;
    }
  }
}
