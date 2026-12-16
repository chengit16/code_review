import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '@ocr/shared';
import {
  PASSWORD_HASHER,
  type PasswordHasher,
} from '../domain/password-hasher';
import {
  type IssuedTokens,
  TOKEN_SERVICE,
  type TokenService,
} from '../domain/token-service';
import { type PublicUser, toPublicUser } from '../domain/user.entity';
import {
  USER_REPOSITORY,
  type UserRepository,
} from '../domain/user.repository';

/** 邮箱不存在时也跑一次哈希比较，避免用响应时间枚举账号。 */
const DUMMY_HASH =
  '$2b$10$7JeE.U4LMr3T11MS7if7IukHgGPfx6wgcgISlDKwscum48RSJVkYu';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function sameDigest(left: string, right: string): boolean {
  const a = Buffer.from(left, 'hex');
  const b = Buffer.from(right, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 认证用例：注册、登录、刷新轮换、登出与当前用户。 */
@Injectable()
export class AuthService {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasher,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
  ) {}

  async register(input: {
    email: string;
    password: string;
  }): Promise<PublicUser> {
    const email = input.email.trim().toLowerCase();
    if ((await this.users.findByEmail(email)) !== null) {
      throw AppError.conflict('邮箱已注册');
    }
    const user = await this.users.create({
      email,
      passwordHash: await this.hasher.hash(input.password),
    });
    return toPublicUser(user);
  }

  async login(input: {
    email: string;
    password: string;
  }): Promise<{ tokens: IssuedTokens; user: PublicUser }> {
    const email = input.email.trim().toLowerCase();
    const user = await this.users.findByEmail(email);
    const matched = await this.hasher.verify(
      input.password,
      user?.passwordHash ?? DUMMY_HASH,
    );
    if (user === null || !matched) {
      throw AppError.unauthorized('邮箱或密码错误');
    }
    const tokens = await this.tokens.issue({ sub: user.id, role: user.role });
    await this.users.setRefreshTokenHash(user.id, sha256(tokens.refreshToken));
    return { tokens, user: toPublicUser(user) };
  }

  async refresh(
    refreshToken: string,
  ): Promise<{ tokens: IssuedTokens; user: PublicUser }> {
    const payload = this.tokens.verifyRefresh(refreshToken);
    if (payload === null) throw AppError.unauthorized('刷新令牌无效或已过期');
    const user = await this.users.findById(payload.sub);
    if (user === null || user.refreshTokenHash === null) {
      throw AppError.unauthorized('会话已失效');
    }
    if (!sameDigest(sha256(refreshToken), user.refreshTokenHash)) {
      throw AppError.unauthorized('会话已失效');
    }
    const tokens = await this.tokens.issue({ sub: user.id, role: user.role });
    await this.users.setRefreshTokenHash(user.id, sha256(tokens.refreshToken));
    return { tokens, user: toPublicUser(user) };
  }

  async logout(refreshToken: string): Promise<void> {
    const payload = this.tokens.verifyRefresh(refreshToken);
    if (payload !== null) {
      await this.users.setRefreshTokenHash(payload.sub, null);
    }
  }

  async me(userId: string): Promise<PublicUser> {
    const user = await this.users.findById(userId);
    if (user === null) throw AppError.unauthorized('用户不存在');
    return toPublicUser(user);
  }
}
