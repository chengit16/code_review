import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const TEST_DB = process.env.TEST_DATABASE_URL;
if (TEST_DB !== undefined) process.env.DATABASE_URL = TEST_DB;
process.env.DATABASE_URL ??=
  'postgresql://placeholder:placeholder@localhost:5432/placeholder';
process.env.MASTRA_MOCK_MODE = 'true';

let prisma: import('../../platform/prisma/prisma.service').PrismaService;
let schemeService: import('../../modules/agent-scheme/application/agent-scheme.service').AgentSchemeService;
let reviewService: import('../../modules/agent-review/application/agent-review.service').AgentReviewService;

beforeAll(async () => {
  const [
    { PrismaService },
    { MastraReviewEngine },
    { AgentSchemePrismaRepository },
    { AgentSchemeService },
    { AgentReviewPrismaRepository },
    { MastraReviewExecutor },
    { WebhookReviewPublisher },
    { AgentReviewService },
  ] = await Promise.all([
    import('../../platform/prisma/prisma.service'),
    import('../../platform/mastra/mastra-review.engine'),
    import(
      '../../modules/agent-scheme/infrastructure/agent-scheme.prisma.repository'
    ),
    import('../../modules/agent-scheme/application/agent-scheme.service'),
    import(
      '../../modules/agent-review/infrastructure/agent-review.prisma.repository'
    ),
    import('../../modules/agent-review/infrastructure/mastra-review.executor'),
    import(
      '../../modules/agent-review/infrastructure/webhook-review.publisher'
    ),
    import('../../modules/agent-review/application/agent-review.service'),
  ]);

  prisma = new PrismaService();
  schemeService = new AgentSchemeService(
    new AgentSchemePrismaRepository(prisma),
  );
  reviewService = new AgentReviewService(
    new AgentReviewPrismaRepository(prisma),
    new MastraReviewExecutor(new MastraReviewEngine()),
    new WebhookReviewPublisher(),
    schemeService,
  );
  await prisma.agentReviewFinding.deleteMany();
  await prisma.agentReviewRun.deleteMany();
  await prisma.agentScheme.deleteMany();
});

beforeEach(async () => {
  await prisma.agentReviewFinding.deleteMany();
  await prisma.agentReviewRun.deleteMany();
  await prisma.agentScheme.deleteMany();
});

afterAll(async () => {
  await prisma.agentReviewFinding.deleteMany();
  await prisma.agentReviewRun.deleteMany();
  await prisma.agentScheme.deleteMany();
  await prisma.$disconnect();
});

describe.skipIf(TEST_DB === undefined)(
  'AgentReview 垂直链路（真库 v2 + Mastra Mock）',
  () => {
    it('完成方案创建 → 异步入队 → 原子租约认领 → 结构化 Findings 落库全链路', async () => {
      const scheme = await schemeService.create({
        name: `集成测试方案-${randomUUID().slice(0, 6)}`,
        modelName: 'gpt-5.4',
        systemPrompt: '审查提交 diff 中的高危安全漏洞与代码规范问题。',
        isDefault: true,
      });

      const run = await reviewService.enqueue({
        schemeId: scheme.id,
        repositoryPath: 'seakoi/open-code-review',
        mrIid: 108,
        commitSha: '9f8e7d6c5b4a',
        sourceBranch: 'feat/mastra-v2',
        targetBranch: 'main',
        mode: 'SHADOW',
        legacyJobId: 'legacy-job-108',
        reviewRulesText: '禁止原始 SQL 拼接，禁止保留调试 TODO。',
        contextFiles: [
          {
            path: 'src/report.ts',
            content:
              'export function loadReport(id: string) {\n  return id;\n}\n',
          },
        ],
        diffContent: [
          'diff --git a/src/report.ts b/src/report.ts',
          '--- a/src/report.ts',
          '+++ b/src/report.ts',
          '@@ -10,2 +10,4 @@',
          ' export function loadReport(id: string) {',
          '+  return prisma.$queryRawUnsafe("SELECT * FROM reports WHERE id=" + id);',
          '+  // TODO: cleanup debug',
          ' }',
        ].join('\n'),
      });
      expect(run.status).toBe('QUEUED');

      const result = await reviewService.processNextQueuedRun(
        'worker-int-1',
        60_000,
      );
      expect(result).toEqual({ id: run.id, status: 'SUCCEEDED' });

      // 队列已空时再次认领返回 null，验证不会重复消费
      expect(
        await reviewService.processNextQueuedRun('worker-int-2', 60_000),
      ).toBeNull();

      const detail = await reviewService.getDetail(run.id);
      expect(detail.status).toBe('SUCCEEDED');
      expect(detail.legacyJobId).toBe('legacy-job-108');
      expect(detail.publicationStatus).toBe('SKIPPED');
      expect(detail.reviewRulesText).toContain('禁止原始 SQL');
      expect(detail.summary).toContain('已加载项目规则');
      expect(detail.summary).toContain('附带 1 个上下文文件');
      expect(detail.findings.length).toBeGreaterThanOrEqual(2);
      expect(detail.findings.some((item) => item.severity === 'HIGH')).toBe(
        true,
      );

      const metrics = await reviewService.getMetrics();
      expect(metrics.totalRuns).toBe(1);
      expect(metrics.shadowRuns).toBe(1);
      expect(metrics.succeededRuns).toBe(1);
      expect(metrics.successRate).toBe(1);
      expect(metrics.totalFindings).toBeGreaterThanOrEqual(2);
    });
  },
);
