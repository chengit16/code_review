import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AccessPrincipal } from '../../modules/auth/domain/token-service';

/** 取当前登录主体；只在 JwtAuthGuard 之后可用。 */
export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AccessPrincipal => {
    const request = context.switchToHttp().getRequest<{
      user?: AccessPrincipal;
    }>();
    if (request.user === undefined) {
      throw new Error('CurrentPrincipal 必须在 JwtAuthGuard 之后使用');
    }
    return request.user;
  },
);
