import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { env } from '../../../config/env';
import type {
  AccessPrincipal,
  IssuedTokens,
  TokenService,
} from '../domain/token-service';

/** JWT 实现：access 与 refresh 用不同密钥，refresh 带 jti 便于轮换。 */
@Injectable()
export class JwtTokenService implements TokenService {
  constructor(private readonly jwt: JwtService) {}

  async issue(principal: AccessPrincipal): Promise<IssuedTokens> {
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(
        { sub: principal.sub, role: principal.role },
        {
          secret: env.JWT_ACCESS_SECRET,
          expiresIn: env.JWT_ACCESS_TTL_SECONDS,
        },
      ),
      this.jwt.signAsync(
        { sub: principal.sub, jti: randomUUID() },
        {
          secret: env.JWT_REFRESH_SECRET,
          expiresIn: env.JWT_REFRESH_TTL_SECONDS,
        },
      ),
    ]);
    return {
      accessToken,
      refreshToken,
      refreshMaxAgeMs: env.JWT_REFRESH_TTL_SECONDS * 1000,
    };
  }

  verifyAccess(token: string): AccessPrincipal | null {
    try {
      const payload = this.jwt.verify<{ sub?: unknown; role?: unknown }>(
        token,
        { secret: env.JWT_ACCESS_SECRET },
      );
      if (typeof payload.sub !== 'string') return null;
      if (payload.role !== 'USER' && payload.role !== 'ADMIN') return null;
      return { sub: payload.sub, role: payload.role };
    } catch {
      return null;
    }
  }

  verifyRefresh(token: string): { sub: string } | null {
    try {
      const payload = this.jwt.verify<{ sub?: unknown }>(token, {
        secret: env.JWT_REFRESH_SECRET,
      });
      return typeof payload.sub === 'string' ? { sub: payload.sub } : null;
    } catch {
      return null;
    }
  }
}
