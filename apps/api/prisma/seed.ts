import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/platform/prisma/generated/client';

const connectionString =
  process.env.DATABASE_URL ?? 'postgresql://localhost:5432/placeholder';
const schema = process.env.DATABASE_SCHEMA ?? 'v2';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }, { schema }),
});

const NOTES = [
  { title: '第一条笔记', body: 'seed 生成的示例数据' },
  { title: '软删除示例', body: '被删除的笔记不会出现在列表里' },
  { title: '分页示例', body: '列表按 createdAt 倒序' },
];

async function main(): Promise<void> {
  const existing = await prisma.note.count({ where: { deletedAt: null } });
  if (existing > 0) {
    console.log('seed: 已有 ' + existing + ' 条笔记，跳过');
    return;
  }
  for (const note of NOTES) {
    await prisma.note.create({ data: note });
  }
  console.log('seed: 写入 ' + NOTES.length + ' 条笔记');
}

main()
  .catch((error: unknown) => {
    console.error('seed 失败:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
