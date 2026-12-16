import { SetMetadata } from '@nestjs/common';
import type { Role } from '../../modules/auth/domain/user.entity';

export const ROLES_KEY = 'roles';

/** 声明访问所需角色；未声明的路由只要求登录。 */
export const Roles = (...roles: Role[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);
