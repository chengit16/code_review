import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import {
  type AccessPrincipal,
  TOKEN_SERVICE,
  type TokenService,
} from '../../modules/auth/domain/token-service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

/** 默认拒绝：除 @Public 之外所有路由都要 Bearer access token。 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AccessPrincipal }>();
    const header = request.headers.authorization;
    const token =
      typeof header === 'string' && header.startsWith('Bearer ')
        ? header.slice('Bearer '.length)
        : undefined;
    if (token === undefined || token === '') {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: '缺少访问令牌',
      });
    }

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
}
