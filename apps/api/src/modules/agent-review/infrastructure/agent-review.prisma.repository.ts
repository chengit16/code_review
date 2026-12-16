import { Injectable } from '@nestjs/common';
import type { Page } from '@ocr/shared';
import { PrismaService } from '../../../platform/prisma';
import type {
  AgentReviewDetailProps,
  AgentReviewFindingProps,
  AgentReviewRun,
} from '../domain/agent-review-run.entity';
import type {
  AgentReviewListFilter,
  AgentReviewMetrics,
  AgentReviewRepository,
} from '../domain/agent-review.repository';
import { toReviewDetailProps, toReviewRunDomain } from './agent-review.mapper';

@Injectable()
export class AgentReviewPrismaRepository implements AgentReviewRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(filter: AgentReviewListFilter): Promise<Page<AgentReviewRun>> {
    const where = {
      ...(filter.status === undefined ? {} : { status: filter.status }),
      ...(filter.mode === undefined ? {} : { mode: filter.mode }),
      ...(filter.repositoryPath === undefined
        ? {}
        : {
            repositoryPath: {
              contains: filter.repositoryPath,
              mode: 'insensitive' as const,
            },
          }),
    };

    const [rows, total] = await Promise.all([
      this.prisma.agentReviewRun.findMany({
        where,
        include: { _count: { select: { findings: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
      }),
      this.prisma.agentReviewRun.count({ where }),
    ]);

    return {
      items: rows.map((row) => toReviewRunDomain(row)),
      page: filter.page,
      pageSize: filter.pageSize,
      total,
    };
  }

  async summarizeMetrics(): Promise<AgentReviewMetrics> {
    const [statusGroups, modeGroups, aggregate, totalFindings] =
      await Promise.all([
        this.prisma.agentReviewRun.groupBy({
          by: ['status'],
          _count: { _all: true },
        }),
        this.prisma.agentReviewRun.groupBy({
          by: ['mode'],
          _count: { _all: true },
        }),
        this.prisma.agentReviewRun.aggregate({
          _avg: { durationMs: true },
          _sum: { promptTokens: true, completionTokens: true },
        }),
        this.prisma.agentReviewFinding.count(),
      ]);

    const byStatus = new Map(
      statusGroups.map((item) => [item.status, item._count._all]),
    );
    const byMode = new Map(
      modeGroups.map((item) => [item.mode, item._count._all]),
    );

    const queuedRuns = byStatus.get('QUEUED') ?? 0;
    const runningRuns = byStatus.get('RUNNING') ?? 0;
    const succeededRuns = byStatus.get('SUCCEEDED') ?? 0;
    const failedRuns = byStatus.get('FAILED') ?? 0;
    const cancelledRuns = byStatus.get('CANCELLED') ?? 0;
    const totalRuns =
      queuedRuns + runningRuns + succeededRuns + failedRuns + cancelledRuns;
    const terminalCount = succeededRuns + failedRuns;

    return {
      totalRuns,
      shadowRuns: byMode.get('SHADOW') ?? 0,
      primaryRuns: byMode.get('PRIMARY') ?? 0,
      queuedRuns,
      runningRuns,
      succeededRuns,
      failedRuns,
      successRate:
        terminalCount === 0
          ? 0
          : Number((succeededRuns / terminalCount).toFixed(4)),
      avgDurationMs:
        aggregate._avg.durationMs === null
          ? null
          : Math.round(aggregate._avg.durationMs),
      totalFindings,
      avgFindingsPerRun:
        succeededRuns === 0
          ? 0
          : Number((totalFindings / succeededRuns).toFixed(2)),
      totalPromptTokens: aggregate._sum.promptTokens ?? 0,
      totalCompletionTokens: aggregate._sum.completionTokens ?? 0,
    };
  }

  async findById(id: string): Promise<AgentReviewRun | null> {
    const row = await this.prisma.agentReviewRun.findUnique({
      where: { id },
      include: { _count: { select: { findings: true } } },
    });
    return row === null ? null : toReviewRunDomain(row);
  }

  async findDetailById(id: string): Promise<AgentReviewDetailProps | null> {
    const row = await this.prisma.agentReviewRun.findUnique({
      where: { id },
      include: {
        findings: {
          orderBy: [{ severity: 'asc' }, { filePath: 'asc' }],
        },
      },
    });
    return row === null ? null : toReviewDetailProps(row);
  }

  async saveQueued(run: AgentReviewRun): Promise<AgentReviewRun> {
    const data = run.toJSON();
    const created = await this.prisma.agentReviewRun.create({
      data: {
        id: data.id,
        schemeId: data.schemeId,
        repositoryPath: data.repositoryPath,
        mrIid: data.mrIid,
        commitSha: data.commitSha,
        sourceBranch: data.sourceBranch,
        targetBranch: data.targetBranch,
        diffContent: data.diffContent,
        reviewRulesText: data.reviewRulesText,
        contextFilesJson: data.contextFilesJson,
        mode: data.mode,
        status: data.status,
        legacyJobId: data.legacyJobId,
      },
      include: { _count: { select: { findings: true } } },
    });
    return toReviewRunDomain(created);
  }

  async saveCancelled(run: AgentReviewRun): Promise<AgentReviewRun> {
    const data = run.toJSON();
    const updated = await this.prisma.agentReviewRun.update({
      where: { id: data.id },
      data: {
        status: data.status,
        finishedAt: data.finishedAt,
      },
      include: { _count: { select: { findings: true } } },
    });
    return toReviewRunDomain(updated);
  }

  async claimNextQueued(
    workerId: string,
    leaseMs: number,
    now: Date,
  ): Promise<AgentReviewRun | null> {
    const leaseExpiresAt = new Date(now.getTime() + leaseMs);
    return this.prisma.withTransaction(async (tx) => {
      const candidate = await tx.agentReviewRun.findFirst({
        where: {
          OR: [
            { status: 'QUEUED' },
            { status: 'RUNNING', leaseExpiresAt: { lt: now } },
          ],
        },
        orderBy: { createdAt: 'asc' },
      });
      if (candidate === null) return null;

      // 条件更新保证多 Worker 并发认领时不会重复消费同一任务
      const claimed = await tx.agentReviewRun.updateMany({
        where: {
          id: candidate.id,
          status: candidate.status,
          ...(candidate.status === 'RUNNING'
            ? { leaseExpiresAt: { lt: now } }
            : {}),
        },
        data: {
          status: 'RUNNING',
          workerId,
          leaseExpiresAt,
          startedAt: candidate.startedAt ?? now,
        },
      });
      if (claimed.count === 0) return null;

      const updated = await tx.agentReviewRun.findUnique({
        where: { id: candidate.id },
        include: { _count: { select: { findings: true } } },
      });
      return updated === null ? null : toReviewRunDomain(updated);
    });
  }

  async saveCompleted(
    run: AgentReviewRun,
    findings: Omit<AgentReviewFindingProps, 'createdAt'>[],
  ): Promise<AgentReviewDetailProps> {
    const data = run.toJSON();
    return this.prisma.withTransaction(async (tx) => {
      await tx.agentReviewFinding.deleteMany({ where: { runId: data.id } });
      if (findings.length > 0) {
        await tx.agentReviewFinding.createMany({
          data: findings.map((item) => ({
            id: item.id,
            runId: data.id,
            filePath: item.filePath,
            lineStart: item.lineStart,
            lineEnd: item.lineEnd,
            severity: item.severity,
            category: item.category,
            title: item.title,
            description: item.description,
            suggestion: item.suggestion,
            confidence: item.confidence,
          })),
        });
      }
      const updated = await tx.agentReviewRun.update({
        where: { id: data.id },
        data: {
          status: data.status,
          summary: data.summary,
          errorMessage: null,
          modelUsed: data.modelUsed,
          promptTokens: data.promptTokens,
          completionTokens: data.completionTokens,
          durationMs: data.durationMs,
          leaseExpiresAt: null,
          finishedAt: data.finishedAt,
        },
        include: {
          findings: {
            orderBy: [{ severity: 'asc' }, { filePath: 'asc' }],
          },
        },
      });
      return toReviewDetailProps(updated);
    });
  }

  async savePublication(
    runId: string,
    publication: {
      status: string;
      message: string | null;
      publishedAt: Date | null;
    },
  ): Promise<void> {
    await this.prisma.agentReviewRun.update({
      where: { id: runId },
      data: {
        publicationStatus: publication.status,
        publicationMessage: publication.message,
        publishedAt: publication.publishedAt,
      },
    });
  }

  async saveFailed(run: AgentReviewRun): Promise<AgentReviewRun> {
    const data = run.toJSON();
    const updated = await this.prisma.agentReviewRun.update({
      where: { id: data.id },
      data: {
        status: data.status,
        errorMessage: data.errorMessage,
        durationMs: data.durationMs,
        leaseExpiresAt: null,
        finishedAt: data.finishedAt,
      },
      include: { _count: { select: { findings: true } } },
    });
    return toReviewRunDomain(updated);
  }
}
