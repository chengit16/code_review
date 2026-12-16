import type {
  Page,
  PageQuery,
  ReviewRunMode,
  ReviewRunStatus,
} from '@ocr/shared';
import type {
  AgentReviewDetailProps,
  AgentReviewFindingProps,
  AgentReviewRun,
} from './agent-review-run.entity';

export const AGENT_REVIEW_REPOSITORY = Symbol('AGENT_REVIEW_REPOSITORY');

export interface AgentReviewListFilter extends PageQuery {
  status?: ReviewRunStatus;
  mode?: ReviewRunMode;
  repositoryPath?: string;
}

export interface AgentReviewMetrics {
  totalRuns: number;
  shadowRuns: number;
  primaryRuns: number;
  queuedRuns: number;
  runningRuns: number;
  succeededRuns: number;
  failedRuns: number;
  successRate: number;
  avgDurationMs: number | null;
  totalFindings: number;
  avgFindingsPerRun: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
}

export interface AgentReviewRepository {
  list(filter: AgentReviewListFilter): Promise<Page<AgentReviewRun>>;
  summarizeMetrics(): Promise<AgentReviewMetrics>;
  findById(id: string): Promise<AgentReviewRun | null>;
  findDetailById(id: string): Promise<AgentReviewDetailProps | null>;
  saveQueued(run: AgentReviewRun): Promise<AgentReviewRun>;
  saveCancelled(run: AgentReviewRun): Promise<AgentReviewRun>;
  claimNextQueued(
    workerId: string,
    leaseMs: number,
    now: Date,
  ): Promise<AgentReviewRun | null>;
  saveCompleted(
    run: AgentReviewRun,
    findings: Omit<AgentReviewFindingProps, 'createdAt'>[],
  ): Promise<AgentReviewDetailProps>;
  savePublication(
    runId: string,
    publication: {
      status: string;
      message: string | null;
      publishedAt: Date | null;
    },
  ): Promise<void>;
  saveFailed(run: AgentReviewRun): Promise<AgentReviewRun>;
}
