import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { CSRF_COOKIE, readCookie, safeEqual } from '../cookies';

/** 双提交校验：csrf cookie 与 x-csrf-token 请求头必须一致。 */
@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const cookie = readCookie(request.headers.cookie, CSRF_COOKIE);
    const header = request.headers['x-csrf-token'];
    if (
      cookie === undefined ||
      typeof header !== 'string' ||
      !safeEqual(cookie, header)
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'CSRF 校验失败',
      });
    }
    return true;
  }
}
