import { describe, expect, it } from 'vitest';
import { AppError } from '@ocr/shared';
import type { PasswordHasher } from '../../domain/password-hasher';
import type { IssuedTokens, TokenService } from '../../domain/token-service';
import { User } from '../../domain/user.entity';
import type { UserRepository } from '../../domain/user.repository';
import { AuthService } from '../auth.service';

class MemoryUserRepository implements UserRepository {
  private readonly users = new Map<string, User>();
  private sequence = 0;

  async findByEmail(email: string): Promise<User | null> {
    return (
      [...this.users.values()].find((user) => user.email === email) ?? null
    );
  }

  async findById(id: string): Promise<User | null> {
    return this.users.get(id) ?? null;
  }

  async create(input: {
    email: string;
    passwordHash: string;
    role?: 'USER' | 'ADMIN';
  }): Promise<User> {
    this.sequence += 1;
    const user = User.restore({
      id: 'user-' + this.sequence,
      email: input.email,
      passwordHash: input.passwordHash,
      role: input.role ?? 'USER',
      refreshTokenHash: null,
      createdAt: new Date(),
    });
    this.users.set(user.id, user);
    return user;
  }

  async setRefreshTokenHash(id: string, hash: string | null): Promise<void> {
    const user = this.users.get(id);
    if (user !== undefined) {
      this.users.set(id, user.withRefreshTokenHash(hash));
    }
  }
}

const hasher: PasswordHasher = {
  hash: async (plain) => 'hashed:' + plain,
  verify: async (plain, stored) => stored === 'hashed:' + plain,
};

let tokenSequence = 0;

const tokens: TokenService = {
  issue: async (principal): Promise<IssuedTokens> => {
    tokenSequence += 1;
    const suffix = ':' + tokenSequence;
    return {
      accessToken: 'access:' + principal.sub + suffix,
      refreshToken: 'refresh:' + principal.sub + suffix,
      refreshMaxAgeMs: 1000,
    };
  },
  verifyAccess: (token) =>
    token.startsWith('access:')
      ? { sub: token.split(':')[1] ?? '', role: 'USER' }
      : null,
  verifyRefresh: (token) =>
    token.startsWith('refresh:') ? { sub: token.split(':')[1] ?? '' } : null,
};

function build(): { service: AuthService; users: MemoryUserRepository } {
  const users = new MemoryUserRepository();
  return { service: new AuthService(users, hasher, tokens), users };
}

describe('AuthService', () => {
  it('注册后可用同一密码登录，邮箱大小写归一', async () => {
    const { service } = build();
    const user = await service.register({
      email: '  Mixed@Case.COM ',
      password: 'a-long-password',
    });
    expect(user.email).toBe('mixed@case.com');
    expect(user).not.toHaveProperty('passwordHash');

    const { tokens: issued, user: logged } = await service.login({
      email: 'Mixed@Case.com',
      password: 'a-long-password',
    });
    expect(logged.id).toBe(user.id);
    expect(issued.accessToken.startsWith('access:' + user.id)).toBe(true);
  });

  it('重复邮箱返回 409，密码错误返回 401', async () => {
    const { service } = build();
    await service.register({ email: 'a@b.co', password: 'a-long-password' });

    await expect(
      service.register({ email: 'a@b.co', password: 'a-long-password' }),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    await expect(
      service.login({ email: 'a@b.co', password: 'wrong-password' }),
    ).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });

    await expect(
      service.login({ email: 'nobody@b.co', password: 'a-long-password' }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('刷新会轮换令牌，旧 refresh 立刻失效', async () => {
    const { service } = build();
    await service.register({ email: 'a@b.co', password: 'a-long-password' });
    const first = await service.login({
      email: 'a@b.co',
      password: 'a-long-password',
    });

    const rotated = await service.refresh(first.tokens.refreshToken);
    expect(rotated.tokens.refreshToken).not.toBe(first.tokens.refreshToken);

    await expect(
      service.refresh(first.tokens.refreshToken),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('登出后 refresh 失效', async () => {
    const { service } = build();
    await service.register({ email: 'a@b.co', password: 'a-long-password' });
    const { tokens: issued } = await service.login({
      email: 'a@b.co',
      password: 'a-long-password',
    });

    await service.logout(issued.refreshToken);
    await expect(service.refresh(issued.refreshToken)).rejects.toMatchObject({
      status: 401,
    });
  });
});
