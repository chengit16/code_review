import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AppError, type Page, type ReviewRunMode } from '@ocr/shared';
import { AgentSchemeService } from '../../agent-scheme/application/agent-scheme.service';
import {
  type AgentReviewDetailProps,
  AgentReviewRun,
} from '../domain/agent-review-run.entity';
import {
  AGENT_REVIEW_REPOSITORY,
  type AgentReviewListFilter,
  type AgentReviewMetrics,
  type AgentReviewRepository,
} from '../domain/agent-review.repository';
import {
  REVIEW_EXECUTOR,
  type ReviewContextFileInput,
  type ReviewExecutor,
} from '../domain/review-executor.port';
import {
  REVIEW_PUBLISHER,
  type ReviewPublisher,
} from '../domain/review-publisher.port';

export interface EnqueueAgentReviewInput {
  schemeId?: string;
  repositoryPath: string;
  mrIid?: number | null;
  commitSha: string;
  sourceBranch?: string | null;
  targetBranch?: string | null;
  diffContent: string;
  reviewRulesText?: string | null;
  contextFiles?: ReviewContextFileInput[];
  mode?: ReviewRunMode;
  legacyJobId?: string | null;
}

function parseContextFiles(raw: string | null): ReviewContextFileInput[] {
  if (raw === null || raw.trim().length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ReviewContextFileInput =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as Record<string, unknown>).path === 'string' &&
        typeof (item as Record<string, unknown>).content === 'string',
    );
  } catch {
    return [];
  }
}

/**
 * Mastra 评审用例编排服务：
 * - HTTP 入口只做方案校验与 QUEUED 入队，绝不同步触发模型调用；
 * - 独立 Worker 进程通过 processNextQueuedRun() 按租约认领并异步执行评审。
 */
@Injectable()
export class AgentReviewService {
  constructor(
    @Inject(AGENT_REVIEW_REPOSITORY)
    private readonly repository: AgentReviewRepository,
    @Inject(REVIEW_EXECUTOR)
    private readonly executor: ReviewExecutor,
    @Inject(REVIEW_PUBLISHER)
    private readonly publisher: ReviewPublisher,
    private readonly schemeService: AgentSchemeService,
  ) {}

  list(filter: AgentReviewListFilter): Promise<Page<AgentReviewRun>> {
    return this.repository.list(filter);
  }

  getMetrics(): Promise<AgentReviewMetrics> {
    return this.repository.summarizeMetrics();
  }

  async getDetail(id: string): Promise<AgentReviewDetailProps> {
    const detail = await this.repository.findDetailById(id);
    if (detail === null) {
      throw new AppError('NOT_FOUND', '评审任务不存在', 404);
    }
    return detail;
  }

  async enqueue(input: EnqueueAgentReviewInput): Promise<AgentReviewRun> {
    const scheme = await this.schemeService.resolveForExecution(input.schemeId);
    const run = AgentReviewRun.enqueue({
      id: randomUUID(),
      schemeId: scheme.id,
      repositoryPath: input.repositoryPath,
      mrIid: input.mrIid ?? null,
      commitSha: input.commitSha,
      sourceBranch: input.sourceBranch ?? null,
      targetBranch: input.targetBranch ?? null,
      diffContent: input.diffContent,
      reviewRulesText: input.reviewRulesText ?? null,
      contextFilesJson:
        input.contextFiles !== undefined && input.contextFiles.length > 0
          ? JSON.stringify(input.contextFiles)
          : null,
      mode: input.mode ?? 'SHADOW',
      legacyJobId: input.legacyJobId ?? null,
      now: new Date(),
    });
    return this.repository.saveQueued(run);
  }

  async cancel(id: string): Promise<AgentReviewRun> {
    const existing = await this.repository.findById(id);
    if (existing === null) {
      throw new AppError('NOT_FOUND', '评审任务不存在', 404);
    }
    const cancelled = existing.cancel(new Date());
    return this.repository.saveCancelled(cancelled);
  }

  /**
   * 独立 Worker 执行入口：认领下一条排队或失租任务并经 Mastra 产出结构化评审结果。
   * @returns 若认领并处理了一条任务，返回其最终状态与任务 ID；队列为空返回 null。
   */
  async processNextQueuedRun(
    workerId: string,
    leaseMs: number,
  ): Promise<{ id: string; status: 'SUCCEEDED' | 'FAILED' } | null> {
    const claimed = await this.repository.claimNextQueued(
      workerId,
      leaseMs,
      new Date(),
    );
    if (claimed === null) return null;

    const startedAt = Date.now();
    try {
      const scheme = await this.schemeService.resolveForExecution(
        claimed.schemeId,
      );
      const output = await this.executor.execute({
        repositoryPath: claimed.repositoryPath,
        mrIid: claimed.mrIid,
        commitSha: claimed.commitSha,
        sourceBranch: claimed.sourceBranch,
        targetBranch: claimed.targetBranch,
        diffContent: claimed.diffContent,
        reviewRulesText: claimed.reviewRulesText,
        contextFiles: parseContextFiles(claimed.contextFilesJson),
        scheme: {
          name: scheme.name,
          modelName: scheme.modelName,
          baseUrl: scheme.baseUrl,
          apiKey: scheme.apiKey,
          apiKeyEnvVar: scheme.apiKeyEnvVar,
          reasoningEffort: scheme.reasoningEffort,
          systemPrompt: scheme.systemPrompt,
          maxSteps: scheme.maxSteps,
        },
      });

      const findings = output.findings.map((item) => ({
        id: randomUUID(),
        runId: claimed.id,
        filePath: item.filePath,
        lineStart: item.lineStart,
        lineEnd: item.lineEnd,
        severity: item.severity,
        category: item.category,
        title: item.title,
        description: item.description,
        suggestion: item.suggestion,
        confidence: item.confidence,
      }));

      const completed = claimed.complete(
        {
          summary: output.summary,
          modelUsed: output.modelUsed,
          promptTokens: output.promptTokens,
          completionTokens: output.completionTokens,
          durationMs: output.durationMs,
          findingCount: findings.length,
        },
        new Date(),
      );
      const saved = await this.repository.saveCompleted(completed, findings);
      try {
        const publishResult = await this.publisher.publish(saved);
        await this.repository.savePublication(claimed.id, {
          status: publishResult.status,
          message: publishResult.message,
          publishedAt: publishResult.status === 'PUBLISHED' ? new Date() : null,
        });
      } catch (publishError: unknown) {
        const msg =
          publishError instanceof Error ? publishError.message : '结果回写异常';
        await this.repository.savePublication(claimed.id, {
          status: 'FAILED',
          message: msg.slice(0, 500),
          publishedAt: null,
        });
      }
      return { id: claimed.id, status: 'SUCCEEDED' };
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Mastra 评审执行失败';
      const failed = claimed.fail(message, Date.now() - startedAt, new Date());
      await this.repository.saveFailed(failed);
      return { id: claimed.id, status: 'FAILED' };
    }
  }
}
