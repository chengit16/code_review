import type { Page } from '@ocr/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSchemeService } from '../../../agent-scheme/application/agent-scheme.service';
import {
  type AgentReviewDetailProps,
  type AgentReviewFindingProps,
  AgentReviewRun,
} from '../../domain/agent-review-run.entity';
import type {
  AgentReviewListFilter,
  AgentReviewMetrics,
  AgentReviewRepository,
} from '../../domain/agent-review.repository';
import type { ReviewExecutor } from '../../domain/review-executor.port';
import type { ReviewPublisher } from '../../domain/review-publisher.port';
import { AgentReviewService } from '../agent-review.service';

class InMemoryAgentReviewRepository implements AgentReviewRepository {
  private readonly runs = new Map<string, AgentReviewRun>();
  private readonly findings = new Map<string, AgentReviewFindingProps[]>();

  async list(filter: AgentReviewListFilter): Promise<Page<AgentReviewRun>> {
    const items = [...this.runs.values()].filter((run) =>
      filter.status === undefined ? true : run.status === filter.status,
    );
    return {
      items: items.slice(0, filter.pageSize),
      page: filter.page,
      pageSize: filter.pageSize,
      total: items.length,
    };
  }

  async summarizeMetrics(): Promise<AgentReviewMetrics> {
    const all = [...this.runs.values()].map((item) => item.toJSON());
    const succeededRuns = all.filter((r) => r.status === 'SUCCEEDED').length;
    const failedRuns = all.filter((r) => r.status === 'FAILED').length;
    const totalFindings = [...this.findings.values()].reduce(
      (sum, list) => sum + list.length,
      0,
    );
    return {
      totalRuns: all.length,
      shadowRuns: all.filter((r) => r.mode === 'SHADOW').length,
      primaryRuns: all.filter((r) => r.mode === 'PRIMARY').length,
      queuedRuns: all.filter((r) => r.status === 'QUEUED').length,
      runningRuns: all.filter((r) => r.status === 'RUNNING').length,
      succeededRuns,
      failedRuns,
      successRate:
        succeededRuns + failedRuns === 0
          ? 0
          : succeededRuns / (succeededRuns + failedRuns),
      avgDurationMs: null,
      totalFindings,
      avgFindingsPerRun:
        succeededRuns === 0 ? 0 : totalFindings / succeededRuns,
      totalPromptTokens: 0,
      totalCompletionTokens: 0,
    };
  }

  async findById(id: string): Promise<AgentReviewRun | null> {
    return this.runs.get(id) ?? null;
  }

  async findDetailById(id: string): Promise<AgentReviewDetailProps | null> {
    const run = this.runs.get(id);
    if (run === undefined) return null;
    return {
      ...run.toJSON(),
      findings: this.findings.get(id) ?? [],
    };
  }

  async saveQueued(run: AgentReviewRun): Promise<AgentReviewRun> {
    this.runs.set(run.id, run);
    return run;
  }

  async saveCancelled(run: AgentReviewRun): Promise<AgentReviewRun> {
    this.runs.set(run.id, run);
    return run;
  }

  async claimNextQueued(
    workerId: string,
    leaseMs: number,
    now: Date,
  ): Promise<AgentReviewRun | null> {
    const queued = [...this.runs.values()].find(
      (item) => item.status === 'QUEUED',
    );
    if (queued === undefined) return null;
    const running = AgentReviewRun.restore({
      ...queued.toJSON(),
      status: 'RUNNING',
      workerId,
      leaseExpiresAt: new Date(now.getTime() + leaseMs),
      startedAt: now,
      updatedAt: now,
    });
    this.runs.set(running.id, running);
    return running;
  }

  async saveCompleted(
    run: AgentReviewRun,
    findings: Omit<AgentReviewFindingProps, 'createdAt'>[],
  ): Promise<AgentReviewDetailProps> {
    this.runs.set(run.id, run);
    const now = new Date();
    const persisted = findings.map((item) => ({ ...item, createdAt: now }));
    this.findings.set(run.id, persisted);
    return { ...run.toJSON(), findings: persisted };
  }

  async saveFailed(run: AgentReviewRun): Promise<AgentReviewRun> {
    this.runs.set(run.id, run);
    return run;
  }

  async savePublication(
    id: string,
    publication: {
      status: string;
      message: string | null;
      publishedAt: Date | null;
    },
  ): Promise<void> {
    const existing = this.runs.get(id);
    if (existing === undefined) return;
    this.runs.set(
      id,
      AgentReviewRun.restore({
        ...existing.toJSON(),
        publicationStatus: publication.status,
        publicationMessage: publication.message,
        publishedAt: publication.publishedAt,
      }),
    );
  }
}

describe('AgentReviewService', () => {
  let repo: InMemoryAgentReviewRepository;
  let executeMock: ReturnType<typeof vi.fn<ReviewExecutor['execute']>>;
  let publishMock: ReturnType<typeof vi.fn<ReviewPublisher['publish']>>;
  let service: AgentReviewService;

  beforeEach(() => {
    repo = new InMemoryAgentReviewRepository();
    executeMock = vi.fn<ReviewExecutor['execute']>();
    publishMock = vi.fn<ReviewPublisher['publish']>().mockResolvedValue({
      status: 'SKIPPED',
      message: 'SHADOW 模式不触发外部回写',
    });
    const schemeService = {
      resolveForExecution: vi.fn().mockResolvedValue({
        id: '11111111-1111-4111-8111-111111111111',
        name: '默认方案',
        description: '',
        modelName: 'gpt-5.4',
        baseUrl: null,
        apiKey: null,
        apiKeyEnvVar: 'MASTRA_DEFAULT_API_KEY',
        reasoningEffort: 'MEDIUM',
        systemPrompt: '严格审查安全漏洞与并发竞态。',
        maxSteps: 6,
        isDefault: true,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    } as unknown as AgentSchemeService;

    service = new AgentReviewService(
      repo,
      { execute: executeMock },
      { publish: publishMock },
      schemeService,
    );
  });

  it('HTTP 入队只写入 QUEUED 状态，绝不同步调用模型执行器', async () => {
    const queued = await service.enqueue({
      repositoryPath: 'group/service',
      commitSha: 'abcdef123456',
      diffContent: '+++ b/src/app.ts\n+const x = 1;',
      mode: 'SHADOW',
      legacyJobId: 'job-42',
    });

    expect(queued.status).toBe('QUEUED');
    expect(executeMock).not.toHaveBeenCalled();
  });

  it('Worker 认领执行成功后落库结构化 Findings，失败时记录错误信息', async () => {
    const first = await service.enqueue({
      repositoryPath: 'group/service',
      commitSha: 'abcdef123456',
      diffContent: '+++ b/src/query.ts\n+prisma.$queryRawUnsafe(sql);',
      reviewRulesText: '严禁拼接原始 SQL 语句。',
      contextFiles: [
        {
          path: 'src/query.ts',
          content: 'export function run(sql: string) {}',
        },
      ],
      mode: 'PRIMARY',
    });

    executeMock.mockResolvedValueOnce({
      summary: '发现 1 项 SQL 注入风险',
      modelUsed: 'gpt-5.4',
      promptTokens: 120,
      completionTokens: 80,
      durationMs: 320,
      findings: [
        {
          filePath: 'src/query.ts',
          lineStart: 1,
          lineEnd: 1,
          severity: 'HIGH',
          category: 'security',
          title: '禁止使用 $queryRawUnsafe',
          description: '存在 SQL 注入风险',
          suggestion: '改用 $queryRaw 参数化模板',
          confidence: 0.95,
        },
      ],
    });
    publishMock.mockResolvedValueOnce({
      status: 'PUBLISHED',
      message: '已回写: feishu',
    });

    const processed = await service.processNextQueuedRun('worker-1', 60_000);
    expect(processed).toEqual({ id: first.id, status: 'SUCCEEDED' });
    expect(executeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        reviewRulesText: '严禁拼接原始 SQL 语句。',
        contextFiles: [
          {
            path: 'src/query.ts',
            content: 'export function run(sql: string) {}',
          },
        ],
      }),
    );

    const detail = await service.getDetail(first.id);
    expect(detail.status).toBe('SUCCEEDED');
    expect(detail.publicationStatus).toBe('PUBLISHED');
    expect(detail.publicationMessage).toBe('已回写: feishu');
    expect(detail.publishedAt).not.toBeNull();
    expect(detail.findings).toHaveLength(1);
    expect(detail.findings[0]?.severity).toBe('HIGH');

    const second = await service.enqueue({
      repositoryPath: 'group/service',
      commitSha: '1234567890ab',
      diffContent: '+++ b/src/a.ts\n+export const a = 1;',
    });
    executeMock.mockRejectedValueOnce(new Error('gateway timeout'));

    const failed = await service.processNextQueuedRun('worker-1', 60_000);
    expect(failed).toEqual({ id: second.id, status: 'FAILED' });
    const failedDetail = await service.getDetail(second.id);
    expect(failedDetail.errorMessage).toContain('gateway timeout');
  });

  it('仅排队中任务允许取消', async () => {
    const queued = await service.enqueue({
      repositoryPath: 'group/service',
      commitSha: 'abcdef123456',
      diffContent: '+++ b/a.ts\n+const a = 1;',
    });
    const cancelled = await service.cancel(queued.id);
    expect(cancelled.status).toBe('CANCELLED');

    await expect(service.cancel(queued.id)).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });
  });
});
