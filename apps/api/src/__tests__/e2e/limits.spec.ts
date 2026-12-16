import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

process.env.DATABASE_URL ??=
  'postgresql://placeholder:placeholder@localhost:5432/placeholder';
process.env.THROTTLE_LIMIT = '3';
process.env.THROTTLE_TTL_MS = '60000';

const prisma = {
  $runCommandRaw: vi.fn(async () => {
    throw new Error('not supported');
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
    .overrideProvider(PrismaService)
    .useValue(prisma)
    .compile();

  app = moduleRef.createNestApplication({ logger: false });
  setupApp(app);
  await app.init();
});

afterAll(async () => {
  await app.close();
});

describe('请求上限', () => {
  it('超过 1MB 的请求体返回 413 Problem Details', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/notes')
      .send({ title: 'x'.repeat(1_200_000) });

    expect(response.status).toBe(413);
    expect(response.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(response.body).toMatchObject({
      status: 413,
      title: 'Payload Too Large',
      code: 'PAYLOAD_TOO_LARGE',
    });
  });

  it('超过限流阈值返回 429 Problem Details', async () => {
    for (let i = 0; i < 3; i += 1) {
      await request(app.getHttpServer()).get('/healthz').expect(200);
    }

    const response = await request(app.getHttpServer()).get('/healthz');

    expect(response.status).toBe(429);
    expect(response.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(response.body).toMatchObject({
      status: 429,
      title: 'Too Many Requests',
      code: 'RATE_LIMITED',
    });
  });
});
