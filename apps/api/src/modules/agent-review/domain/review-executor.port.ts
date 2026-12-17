import type { FindingSeverity, ReasoningEffort } from '@ocr/shared';

export const REVIEW_EXECUTOR = Symbol('REVIEW_EXECUTOR');

export interface ReviewContextFileInput {
  path: string;
  content: string;
}

export interface ReviewExecutionInput {
  repositoryPath: string;
  mrIid: number | null;
  commitSha: string;
  sourceBranch: string | null;
  targetBranch: string | null;
  diffContent: string;
  reviewRulesText: string | null;
  contextFiles: ReviewContextFileInput[];
  scheme: {
    name: string;
    modelName: string;
    baseUrl: string | null;
    apiKey?: string | null;
    apiKeyEnvVar: string;
    reasoningEffort: ReasoningEffort;
    systemPrompt: string;
    maxSteps: number;
  };
}

export interface ExecutedReviewFinding {
  filePath: string;
  lineStart: number | null;
  lineEnd: number | null;
  severity: FindingSeverity;
  category: string;
  title: string;
  description: string;
  suggestion: string | null;
  confidence: number;
}

export interface ReviewExecutionResult {
  summary: string;
  findings: ExecutedReviewFinding[];
  modelUsed: string;
  promptTokens: number | null;
  completionTokens: number | null;
  durationMs: number;
}

export interface ReviewExecutor {
  execute(input: ReviewExecutionInput): Promise<ReviewExecutionResult>;
}
