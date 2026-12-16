import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const TEST_DB = process.env.TEST_DATABASE_URL;
if (TEST_DB !== undefined) process.env.DATABASE_URL = TEST_DB;
process.env.DATABASE_URL ??=
  'postgresql://placeholder:placeholder@localhost:5432/placeholder';

let prisma: import('../../platform/prisma/prisma.service').PrismaService;
let repository: import('../../modules/note/infrastructure/note.prisma.repository').NotePrismaRepository;

beforeAll(async () => {
  const [{ PrismaService }, { NotePrismaRepository }] = await Promise.all([
    import('../../platform/prisma/prisma.service'),
    import('../../modules/note/infrastructure/note.prisma.repository'),
  ]);
  prisma = new PrismaService();
  repository = new NotePrismaRepository(prisma);
  await prisma.note.deleteMany();
});

beforeEach(async () => {
  await prisma.note.deleteMany();
});

afterAll(async () => {
  await prisma.note.deleteMany();
  await prisma.$disconnect();
});

describe.skipIf(TEST_DB === undefined)('NotePrismaRepository（真库）', () => {
  it('写入后可读，软删除后列表与详情都查不到', async () => {
    const first = await repository.create({ title: 'a', body: '' });
    const second = await repository.create({ title: 'b', body: '' });

    const page = await repository.list({ page: 1, pageSize: 10 });
    expect(page.total).toBe(2);
    expect(page.items.map((note) => note.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );

    expect(await repository.softDelete(first.id)).toBe(true);
    const after = await repository.list({ page: 1, pageSize: 10 });
    expect(after.total).toBe(1);
    expect(after.items[0]?.id).toBe(second.id);
    expect(await repository.findById(first.id)).toBeNull();
    expect(await repository.softDelete(first.id)).toBe(false);
  });

  it('createMany 批量写入在同一事务内', async () => {
    const rows = await repository.createMany([
      { title: 'x', body: '' },
      { title: 'y', body: '' },
    ]);
    expect(rows).toHaveLength(2);
    expect(await prisma.note.count()).toBe(2);
  });

  it('事务抛错时整批回滚', async () => {
    await expect(
      prisma.withTransaction(async (tx) => {
        await tx.note.create({ data: { title: 'x' } });
        await tx.note.create({ data: { title: 'y' } });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(await prisma.note.count()).toBe(0);
  });

  it('写入物理落库到隔离 schema（v2），不触碰 public schema', async () => {
    await repository.create({ title: 'schema-check', body: '' });
    const rows = await prisma.$queryRaw<Array<{ table_schema: string }>>`
      SELECT table_schema
      FROM information_schema.tables
      WHERE table_name = 'notes'
        AND table_schema NOT IN ('pg_catalog', 'information_schema')
    `;
    expect(rows.map((item) => item.table_schema)).toEqual([
      process.env.DATABASE_SCHEMA ?? 'v2',
    ]);
  });
});
