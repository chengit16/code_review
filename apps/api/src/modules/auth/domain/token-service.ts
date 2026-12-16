import type { Role } from './user.entity';

/** 令牌服务注入令牌。 */
export const TOKEN_SERVICE = Symbol('TOKEN_SERVICE');

/** 通过鉴权后挂在 request.user 上的主体。 */
export interface AccessPrincipal {
  sub: string;
  role: Role;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  refreshMaxAgeMs: number;
}

export interface TokenService {
  issue(principal: AccessPrincipal): Promise<IssuedTokens>;
  verifyAccess(token: string): AccessPrincipal | null;
  verifyRefresh(token: string): { sub: string } | null;
}
