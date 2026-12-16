import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { User } from '../../modules/auth/domain/user.entity';
import {
  USER_REPOSITORY,
  type UserRepository,
} from '../../modules/auth/domain/user.repository';

process.env.DATABASE_URL ??=
  'postgresql://placeholder:placeholder@localhost:5432/placeholder';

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

const users = new MemoryUserRepository();

const prisma = {
  $runCommandRaw: vi.fn(async () => {
    throw new Error('not supported');
  }),
  $queryRawUnsafe: vi.fn(async () => [{ '?column?': 1 }]),
  $disconnect: vi.fn(async () => undefined),
};

const EMAIL = 'user@example.com';
const PASSWORD = 'correct-horse-battery';

let app: INestApplication;
let accessToken = '';
let refreshCookie = '';
let csrfCookie = '';

function pickCookies(headers: Record<string, unknown>): void {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  for (const line of list) {
    const pair = String(line).split(';')[0] ?? '';
    const index = pair.indexOf('=');
    if (index === -1) continue;
    const name = pair.slice(0, index);
    const value = pair.slice(index + 1);
    if (name === 'cs_refresh') refreshCookie = value;
    if (name === 'cs_csrf') csrfCookie = value;
  }
}

beforeAll(async () => {
  const [{ AppModule }, { setupApp }, { PrismaService }] = await Promise.all([
    import('../../app.module'),
    import('../../app.setup'),
    import('../../platform/prisma/prisma.service'),
  ]);

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue(prisma)
    .overrideProvider(USER_REPOSITORY)
    .useValue(users)
    .compile();

  app = moduleRef.createNestApplication({ logger: false });
  setupApp(app);
  await app.init();
});

afterAll(async () => {
  await app.close();
});

describe('认证', () => {
  it('未登录访问 /auth/me 返回 401 Problem Details', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/auth/me');
    expect(response.status).toBe(401);
    expect(response.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(response.body).toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
  });

  it('注册后登录返回 access token，重复注册 409', async () => {
    const registered = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: EMAIL, password: PASSWORD });
    expect(registered.status).toBe(201);
    expect(registered.body).toMatchObject({ email: EMAIL, role: 'USER' });
    expect(JSON.stringify(registered.body)).not.toContain('passwordHash');

    const duplicate = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: EMAIL, password: PASSWORD });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toMatchObject({ code: 'CONFLICT' });

    const wrong = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: EMAIL, password: 'wrong-password-123' });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toMatchObject({ code: 'UNAUTHORIZED' });

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: EMAIL, password: PASSWORD });
    expect(login.status).toBe(200);
    accessToken = login.body.accessToken as string;
    expect(accessToken.length).toBeGreaterThan(0);
    pickCookies(login.headers as Record<string, unknown>);
    expect(refreshCookie.length).toBeGreaterThan(0);
    expect(csrfCookie.length).toBeGreaterThan(0);

    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer ' + accessToken);
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ email: EMAIL });
  });

  it('刷新缺少 CSRF 头返回 403', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'cs_refresh=' + refreshCookie + '; cs_csrf=' + csrfCookie);
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('带 CSRF 刷新会轮换 refresh token', async () => {
    const previous = refreshCookie;
    const refreshed = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'cs_refresh=' + refreshCookie + '; cs_csrf=' + csrfCookie)
      .set('x-csrf-token', csrfCookie);
    expect(refreshed.status).toBe(200);
    expect(typeof refreshed.body.accessToken).toBe('string');
    pickCookies(refreshed.headers as Record<string, unknown>);
    expect(refreshCookie).not.toBe(previous);

    const stale = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'cs_refresh=' + previous + '; cs_csrf=' + csrfCookie)
      .set('x-csrf-token', csrfCookie);
    expect(stale.status).toBe(401);
    expect(stale.body).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('登出后 refresh 失效', async () => {
    const loggedOut = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', 'cs_refresh=' + refreshCookie + '; cs_csrf=' + csrfCookie)
      .set('x-csrf-token', csrfCookie);
    expect(loggedOut.status).toBe(204);

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'cs_refresh=' + refreshCookie + '; cs_csrf=' + csrfCookie)
      .set('x-csrf-token', csrfCookie);
    expect(response.status).toBe(401);
  });
});
