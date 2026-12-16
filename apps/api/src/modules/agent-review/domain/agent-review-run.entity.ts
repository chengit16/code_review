import {
  AppError,
  type FindingSeverity,
  type ReviewRunMode,
  type ReviewRunStatus,
} from '@ocr/shared';

export interface AgentReviewFindingProps {
  id: string;
  runId: string;
  filePath: string;
  lineStart: number | null;
  lineEnd: number | null;
  severity: FindingSeverity;
  category: string;
  title: string;
  description: string;
  suggestion: string | null;
  confidence: number;
  createdAt: Date;
}

export interface AgentReviewRunProps {
  id: string;
  schemeId: string;
  repositoryPath: string;
  mrIid: number | null;
  commitSha: string;
  sourceBranch: string | null;
  targetBranch: string | null;
  diffContent: string;
  reviewRulesText: string | null;
  contextFilesJson: string | null;
  mode: ReviewRunMode;
  status: ReviewRunStatus;
  legacyJobId: string | null;
  summary: string | null;
  errorMessage: string | null;
  modelUsed: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  durationMs: number | null;
  publicationStatus: string;
  publicationMessage: string | null;
  publishedAt: Date | null;
  workerId: string | null;
  leaseExpiresAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  findingCount: number;
}

export interface AgentReviewDetailProps extends AgentReviewRunProps {
  findings: AgentReviewFindingProps[];
}

/** Mastra 评审任务聚合根：封装入队、租约认领、完成、失败与取消的状态机不变量。 */
export class AgentReviewRun {
  private constructor(private readonly props: AgentReviewRunProps) {}

  static enqueue(input: {
    id: string;
    schemeId: string;
    repositoryPath: string;
    mrIid?: number | null;
    commitSha: string;
    sourceBranch?: string | null;
    targetBranch?: string | null;
    diffContent: string;
    reviewRulesText?: string | null;
    contextFilesJson?: string | null;
    mode?: ReviewRunMode;
    legacyJobId?: string | null;
    now: Date;
  }): AgentReviewRun {
    const repositoryPath = input.repositoryPath.trim();
    const commitSha = input.commitSha.trim();
    const diffContent = input.diffContent.trim();

    if (repositoryPath.length === 0) {
      throw new AppError('VALIDATION_FAILED', '仓库路径不能为空', 400);
    }
    if (commitSha.length < 7) {
      throw new AppError('VALIDATION_FAILED', '提交 SHA 至少 7 位字符', 400);
    }
    if (diffContent.length === 0) {
      throw new AppError('VALIDATION_FAILED', '待评审 Diff 内容不能为空', 400);
    }

    return new AgentReviewRun({
      id: input.id,
      schemeId: input.schemeId,
      repositoryPath,
      mrIid: input.mrIid ?? null,
      commitSha,
      sourceBranch: input.sourceBranch?.trim() || null,
      targetBranch: input.targetBranch?.trim() || null,
      diffContent,
      reviewRulesText: input.reviewRulesText?.trim() || null,
      contextFilesJson: input.contextFilesJson ?? null,
      mode: input.mode ?? 'SHADOW',
      status: 'QUEUED',
      legacyJobId: input.legacyJobId?.trim() || null,
      summary: null,
      errorMessage: null,
      modelUsed: null,
      promptTokens: null,
      completionTokens: null,
      durationMs: null,
      publicationStatus: 'SKIPPED',
      publicationMessage: null,
      publishedAt: null,
      workerId: null,
      leaseExpiresAt: null,
      startedAt: null,
      finishedAt: null,
      createdAt: input.now,
      updatedAt: input.now,
      findingCount: 0,
    });
  }

  static restore(props: AgentReviewRunProps): AgentReviewRun {
    return new AgentReviewRun({ ...props });
  }

  get id(): string {
    return this.props.id;
  }

  get schemeId(): string {
    return this.props.schemeId;
  }

  get status(): ReviewRunStatus {
    return this.props.status;
  }

  get repositoryPath(): string {
    return this.props.repositoryPath;
  }

  get commitSha(): string {
    return this.props.commitSha;
  }

  get diffContent(): string {
    return this.props.diffContent;
  }

  get mrIid(): number | null {
    return this.props.mrIid;
  }

  get sourceBranch(): string | null {
    return this.props.sourceBranch;
  }

  get targetBranch(): string | null {
    return this.props.targetBranch;
  }

  get reviewRulesText(): string | null {
    return this.props.reviewRulesText;
  }

  get contextFilesJson(): string | null {
    return this.props.contextFilesJson;
  }

  /** 仅允许取消尚未开始执行的排队任务。 */
  cancel(now: Date): AgentReviewRun {
    if (this.props.status !== 'QUEUED') {
      throw new AppError('CONFLICT', '仅排队中任务允许取消', 409);
    }
    return AgentReviewRun.restore({
      ...this.props,
      status: 'CANCELLED',
      finishedAt: now,
      updatedAt: now,
    });
  }

  /** 记录 Mastra 执行成功并封装度量信息。 */
  complete(
    result: {
      summary: string;
      modelUsed: string;
      promptTokens: number | null;
      completionTokens: number | null;
      durationMs: number;
      findingCount: number;
    },
    now: Date,
  ): AgentReviewRun {
    if (this.props.status !== 'RUNNING') {
      throw new AppError('CONFLICT', '仅运行中任务可流转为成功态', 409);
    }
    return AgentReviewRun.restore({
      ...this.props,
      status: 'SUCCEEDED',
      summary: result.summary,
      errorMessage: null,
      modelUsed: result.modelUsed,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      durationMs: result.durationMs,
      findingCount: result.findingCount,
      leaseExpiresAt: null,
      finishedAt: now,
      updatedAt: now,
    });
  }

  /** 记录 Mastra 执行失败原因。 */
  fail(errorMessage: string, durationMs: number, now: Date): AgentReviewRun {
    if (this.props.status !== 'RUNNING') {
      throw new AppError('CONFLICT', '仅运行中任务可流转为失败态', 409);
    }
    return AgentReviewRun.restore({
      ...this.props,
      status: 'FAILED',
      errorMessage: errorMessage.slice(0, 1000),
      durationMs,
      leaseExpiresAt: null,
      finishedAt: now,
      updatedAt: now,
    });
  }

  toJSON(): AgentReviewRunProps {
    return { ...this.props };
  }
}
