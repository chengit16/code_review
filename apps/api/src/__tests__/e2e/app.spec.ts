import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { User } from '../../modules/auth/domain/user.entity';
import {
  USER_REPOSITORY,
  type UserRepository,
} from '../../modules/auth/domain/user.repository';
import { NoteService } from '../../modules/note/application/note.service';
import { AppError } from '@ocr/shared';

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
let accessToken = '';

const noteService = {
  list: vi.fn(),
  create: vi.fn(async (input: { title: string; body: string }) => ({
    id: '6f0c5f5e-6b0a-4c1e-9a4e-2e6d7f8a9b0c',
    ...input,
    createdAt: new Date(),
    updatedAt: new Date(),
  })),
  get: vi.fn(),
  bulkCreate: vi.fn(async (items: Array<{ title: string; body: string }>) =>
    items.map((input, index) => ({
      id: 'note-' + index,
      ...input,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  ),
  remove: vi.fn(async () => undefined),
};

const prisma = {
  $runCommandRaw: vi.fn(async () => {
    throw new Error('Use the mongodb provider to run this command');
  }),
  $queryRawUnsafe: vi.fn(async () => [{ '?column?': 1 }]),
  $disconnect: vi.fn(async () => undefined),
};

let app: INestApplication;

beforeAll(async () => {
  const [{ AppModule }, { setupApp }, { PrismaService }] = await Promise.all([
    import('../../app.module'),
    import('../../app.setup'),
    import('../../platform/prisma/prisma.service'),
  ]);

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(NoteService)
    .useValue(noteService)
    .overrideProvider(PrismaService)
    .useValue(prisma)
    .overrideProvider(USER_REPOSITORY)
    .useValue(users)
    .compile();

  app = moduleRef.createNestApplication({ logger: false });
  setupApp(app);
  await app.init();

  const email = 'notes-e2e@example.com';
  const password = 'correct-horse-battery';
  await request(app.getHttpServer())
    .post('/api/v1/auth/register')
    .send({ email, password })
    .expect(201);
  const login = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .send({ email, password })
    .expect(200);
  accessToken = login.body.accessToken as string;
});

afterAll(async () => {
  await app.close();
});

describe('HTTP 契约', () => {
  it('匿名写笔记返回 401', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/notes')
      .send({ title: '匿名' });
    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('POST /notes 校验失败返回 Problem Details + errors', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/notes')
      .set('Authorization', 'Bearer ' + accessToken)
      .send({ title: '' });

    expect(response.status).toBe(400);
    expect(response.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(response.body).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
    expect(response.body.errors).toEqual([
      { path: 'title', message: expect.any(String) },
    ]);
  });

  it('POST /notes 剥离未知字段并应用默认值', async () => {
    noteService.create.mockClear();
    const response = await request(app.getHttpServer())
      .post('/api/v1/notes')
      .set('Authorization', 'Bearer ' + accessToken)
      .send({ title: ' 标题 ', extra: 'drop-me' });

    expect(response.status).toBe(201);
    expect(noteService.create).toHaveBeenCalledWith({
      title: '标题',
      body: '',
    });
    expect(response.body).toMatchObject({ title: '标题', body: '' });
  });

  it('GET /notes/:id 拒绝非 UUID', async () => {
    const response = await request(app.getHttpServer()).get(
      '/api/v1/notes/not-a-uuid',
    );
    expect(response.status).toBe(400);
    expect(response.body.errors).toEqual([
      { path: 'id', message: expect.any(String) },
    ]);
  });

  it('GET /healthz 返回 Terminus 形状与安全响应头', async () => {
    const response = await request(app.getHttpServer()).get('/healthz');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: 'ok' });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('GET /readyz 失败时 503 且不泄露数据库地址', async () => {
    prisma.$queryRawUnsafe.mockRejectedValueOnce(
      new Error('connect ECONNREFUSED 10.0.0.5:5432'),
    );
    const response = await request(app.getHttpServer()).get('/readyz');

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      status: 'error',
      error: { database: { status: 'down', message: 'check failed' } },
    });
    expect(JSON.stringify(response.body)).not.toContain('10.0.0.5');
  });

  it('POST /notes/bulk 批量创建返回数组，空批次 400', async () => {
    const ok = await request(app.getHttpServer())
      .post('/api/v1/notes/bulk')
      .set('Authorization', 'Bearer ' + accessToken)
      .send({ items: [{ title: 'a' }, { title: 'b', body: 'x' }] });
    expect(ok.status).toBe(201);
    expect(ok.body).toHaveLength(2);

    const empty = await request(app.getHttpServer())
      .post('/api/v1/notes/bulk')
      .set('Authorization', 'Bearer ' + accessToken)
      .send({ items: [] });
    expect(empty.status).toBe(400);
    expect(empty.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('DELETE /notes/:id 软删除返回 204，缺失返回 404', async () => {
    const id = '6f0c5f5e-6b0a-4c1e-9a4e-2e6d7f8a9b0c';
    const ok = await request(app.getHttpServer())
      .delete('/api/v1/notes/' + id)
      .set('Authorization', 'Bearer ' + accessToken);
    expect(ok.status).toBe(204);
    expect(noteService.remove).toHaveBeenCalledWith(id);

    noteService.remove.mockRejectedValueOnce(AppError.notFound('笔记不存在'));
    const missing = await request(app.getHttpServer())
      .delete('/api/v1/notes/' + id)
      .set('Authorization', 'Bearer ' + accessToken);
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ code: 'NOT_FOUND' });
  });
});
