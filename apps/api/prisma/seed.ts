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

async function seedDefaultScheme(): Promise<void> {
  const existing = await prisma.agentScheme.count({
    where: { deletedAt: null },
  });
  if (existing > 0) {
    console.log('seed: 已有 ' + existing + ' 个 Mastra 评审方案，跳过');
    return;
  }
  await prisma.agentScheme.create({
    data: {
      name: '默认 Mastra 代码评审方案',
      description: '面向 GitLab MR 的结构化安全、正确性与并发缺陷评审默认方案',
      modelName: 'gpt-5.4',
      apiKeyEnvVar: 'MASTRA_DEFAULT_API_KEY',
      reasoningEffort: 'MEDIUM',
      systemPrompt:
        '你是资深代码评审专家。请严格审查提交的 unified diff，重点识别安全漏洞、并发竞态、数据一致性风险与逻辑缺陷，仅输出高置信度、可执行的具体问题及修复建议。',
      maxSteps: 6,
      isDefault: true,
      isActive: true,
    },
  });
  console.log('seed: 写入默认 Mastra 评审方案');
}

async function run(): Promise<void> {
  await main();
  await seedDefaultScheme();
}

run()
  .catch((error: unknown) => {
    console.error('seed 失败:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
