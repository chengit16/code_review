import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AccessPrincipal } from '../../modules/auth/domain/token-service';
import type { Role } from '../../modules/auth/domain/user.entity';
import { ROLES_KEY } from '../decorators/roles.decorator';

/** 角色校验：只对声明了 @Roles 的路由生效。 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (required === undefined || required.length === 0) return true;

    const request = context
      .switchToHttp()
      .getRequest<{ user?: AccessPrincipal }>();
    const role = request.user?.role;
    if (role === undefined || !required.includes(role)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: '角色不足',
      });
    }
    return true;
  }
}
