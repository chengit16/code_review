import type {
  AgentReviewFinding as PrismaFinding,
  AgentReviewRun as PrismaRun,
} from '../../../platform/prisma/generated/client';
import {
  type AgentReviewDetailProps,
  type AgentReviewFindingProps,
  AgentReviewRun,
} from '../domain/agent-review-run.entity';

type PrismaRunWithCount = PrismaRun & {
  _count?: { findings: number };
};

export function toReviewFindingProps(
  row: PrismaFinding,
): AgentReviewFindingProps {
  return {
    id: row.id,
    runId: row.runId,
    filePath: row.filePath,
    lineStart: row.lineStart,
    lineEnd: row.lineEnd,
    severity: row.severity,
    category: row.category,
    title: row.title,
    description: row.description,
    suggestion: row.suggestion,
    confidence: row.confidence,
    createdAt: row.createdAt,
  };
}

export function toReviewRunDomain(
  row: PrismaRunWithCount,
  findingCountOverride?: number,
): AgentReviewRun {
  return AgentReviewRun.restore({
    id: row.id,
    schemeId: row.schemeId,
    repositoryPath: row.repositoryPath,
    mrIid: row.mrIid,
    commitSha: row.commitSha,
    sourceBranch: row.sourceBranch,
    targetBranch: row.targetBranch,
    diffContent: row.diffContent,
    reviewRulesText: row.reviewRulesText,
    contextFilesJson: row.contextFilesJson,
    mode: row.mode,
    status: row.status,
    legacyJobId: row.legacyJobId,
    summary: row.summary,
    errorMessage: row.errorMessage,
    modelUsed: row.modelUsed,
    promptTokens: row.promptTokens,
    completionTokens: row.completionTokens,
    durationMs: row.durationMs,
    publicationStatus: row.publicationStatus,
    publicationMessage: row.publicationMessage,
    publishedAt: row.publishedAt,
    workerId: row.workerId,
    leaseExpiresAt: row.leaseExpiresAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    findingCount: findingCountOverride ?? row._count?.findings ?? 0,
  });
}

export function toReviewDetailProps(
  row: PrismaRun & { findings: PrismaFinding[] },
): AgentReviewDetailProps {
  const run = toReviewRunDomain(row, row.findings.length).toJSON();
  return {
    ...run,
    findings: row.findings.map(toReviewFindingProps),
  };
}
