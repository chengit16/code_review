import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { Agent } from '@mastra/core/agent';
import { Injectable } from '@nestjs/common';
import {
  FINDING_SEVERITIES,
  type FindingSeverity,
  type ReasoningEffort,
} from '@ocr/shared';
import { z } from 'zod';
import { env } from '../../config/env';
import {
  createReviewTools,
  parseChangedFilesFromDiff,
  type ReviewContextFile,
} from './mastra-review.tools';

const mastraFindingSchema = z.object({
  filePath: z.string().min(1),
  lineStart: z.number().int().positive().nullable().default(null),
  lineEnd: z.number().int().positive().nullable().default(null),
  severity: z.enum(FINDING_SEVERITIES),
  category: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  suggestion: z.string().nullable().default(null),
  confidence: z.number().min(0).max(1).default(0.8),
});

const mastraReviewOutputSchema = z.object({
  summary: z.string().min(1),
  findings: z.array(mastraFindingSchema),
});

export interface MastraReviewRequest {
  repositoryPath: string;
  mrIid: number | null;
  commitSha: string;
  sourceBranch: string | null;
  targetBranch: string | null;
  diffContent: string;
  reviewRulesText: string | null;
  contextFiles: ReviewContextFile[];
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

export interface MastraReviewFindingOutput {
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

export interface MastraReviewResult {
  summary: string;
  findings: MastraReviewFindingOutput[];
  modelUsed: string;
  promptTokens: number | null;
  completionTokens: number | null;
  durationMs: number;
}

function buildReviewPrompt(input: MastraReviewRequest): string {
  const headerLines = [
    `仓库: ${input.repositoryPath}`,
    `提交: ${input.commitSha}`,
    input.mrIid === null ? null : `MR: !${input.mrIid}`,
    input.sourceBranch === null || input.targetBranch === null
      ? null
      : `分支: ${input.sourceBranch} -> ${input.targetBranch}`,
  ].filter((line): line is string => line !== null);

  return [
    '请按以下多步工作流执行代码评审，并最终输出严格符合结构化契约的结果：',
    '1. 先调用 listChangedFiles 与 getReviewRules 获取变更文件清单与仓库规范；',
    '2. 对存在疑点的文件调用 readContextFile 核验上下文，避免因缺少周边代码导致误报；',
    '3. 仅输出高置信度、可执行的具体缺陷与修复建议。',
    '',
    headerLines.join('\n'),
    input.reviewRulesText && input.reviewRulesText.trim().length > 0
      ? `\n仓库评审规则摘要：\n${input.reviewRulesText.slice(0, 2000)}`
      : '',
    input.contextFiles.length > 0
      ? `\n已附带 ${input.contextFiles.length} 个变更文件的完整上下文快照，可通过 readContextFile 按需读取。`
      : '',
    '',
    '```diff',
    input.diffContent,
    '```',
  ].join('\n');
}

function runDeterministicHeuristic(
  input: MastraReviewRequest,
): Omit<MastraReviewResult, 'durationMs'> {
  const findings: MastraReviewFindingOutput[] = [];
  const lines = input.diffContent.split('\n');
  let currentFile = 'unknown';
  let currentLine = 0;

  for (const raw of lines) {
    const fileMatch = /^\+\+\+\s+(?:b\/)?(.+)$/.exec(raw);
    if (fileMatch?.[1] !== undefined) {
      currentFile = fileMatch[1].trim();
      continue;
    }
    const hunkMatch = /^@@\s+-\d+(?:,\d+)?\s+\+(\d+)/.exec(raw);
    if (hunkMatch?.[1] !== undefined) {
      currentLine = Number(hunkMatch[1]) - 1;
      continue;
    }
    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      currentLine += 1;
      const added = raw.slice(1);
      if (/\b(?:eval|new Function)\s*\(|dangerouslySetInnerHTML/.test(added)) {
        findings.push({
          filePath: currentFile,
          lineStart: currentLine,
          lineEnd: currentLine,
          severity: 'CRITICAL',
          category: 'security',
          title: '存在动态代码执行或 XSS 注入风险',
          description: `新增代码包含高危执行原语：${added.trim().slice(0, 120)}`,
          suggestion: '移除动态执行或改用安全解析与显式转义渲染。',
          confidence: 0.92,
        });
      } else if (/\$queryRawUnsafe|\$executeRawUnsafe/.test(added)) {
        findings.push({
          filePath: currentFile,
          lineStart: currentLine,
          lineEnd: currentLine,
          severity: 'HIGH',
          category: 'security',
          title: '检测到非参数化原生 SQL 调用',
          description: '新增代码调用 Unsafe 原生 SQL 方法，可能引发 SQL 注入。',
          suggestion: '改用参数化 $queryRaw / $executeRaw 模板或 Prisma 查询。',
          confidence: 0.9,
        });
      } else if (/TODO|FIXME|console\.log\(/.test(added)) {
        findings.push({
          filePath: currentFile,
          lineStart: currentLine,
          lineEnd: currentLine,
          severity: 'LOW',
          category: 'maintainability',
          title: '遗留调试日志或未完成标记',
          description: `新增变更包含待清理片段：${added.trim().slice(0, 120)}`,
          suggestion: '合入前替换为结构化日志或补充对应追踪单。',
          confidence: 0.78,
        });
      }
    } else if (!raw.startsWith('-')) {
      currentLine += 1;
    }
  }

  const changedFiles = parseChangedFilesFromDiff(input.diffContent);
  const rulesNote =
    input.reviewRulesText && input.reviewRulesText.trim().length > 0
      ? '（已加载项目规则）'
      : '';
  const contextNote =
    input.contextFiles.length > 0
      ? `，附带 ${input.contextFiles.length} 个上下文文件`
      : '';
  const summary =
    findings.length === 0
      ? `[Mastra Mock] 已完成 ${input.repositoryPath}（${input.commitSha.slice(0, 8)}）${changedFiles.length} 个变更文件评审${rulesNote}${contextNote}，未发现高危规则命中。`
      : `[Mastra Mock] 已完成 ${input.repositoryPath}（${input.commitSha.slice(0, 8)}）${changedFiles.length} 个变更文件评审${rulesNote}${contextNote}，发现 ${findings.length} 项待关注问题。`;

  return {
    summary,
    findings,
    modelUsed: `${input.scheme.modelName} (mock)`,
    promptTokens: Math.max(1, Math.ceil(input.diffContent.length / 4)),
    completionTokens: Math.max(1, findings.length * 48 + 32),
  };
}

/**
 * Mastra Agent 评审执行引擎：统一封装 OpenAI 兼容模型提供方与结构化 Zod 输出；
 * 在 MASTRA_MOCK_MODE=true 时走确定性离线启发式评审，便于本地与 CI 零成本验证。
 */
@Injectable()
export class MastraReviewEngine {
  async execute(input: MastraReviewRequest): Promise<MastraReviewResult> {
    const startedAt = Date.now();
    if (env.MASTRA_MOCK_MODE) {
      const mock = runDeterministicHeuristic(input);
      return { ...mock, durationMs: Date.now() - startedAt };
    }

    const apiKey =
      (input.scheme.apiKey && input.scheme.apiKey.trim().length > 0
        ? input.scheme.apiKey.trim()
        : undefined) ??
      process.env[input.scheme.apiKeyEnvVar] ??
      env.MASTRA_DEFAULT_API_KEY;
    const baseURL =
      input.scheme.baseUrl ??
      env.MASTRA_DEFAULT_BASE_URL ??
      'https://api.openai.com/v1';

    if (apiKey === undefined || apiKey.trim().length === 0) {
      throw new Error(
        `未配置方案 API Key（请在 Agent 方案页面直接填写 API Key，或配置环境变量 ${input.scheme.apiKeyEnvVar}；开发联调可启用 MASTRA_MOCK_MODE=true）`,
      );
    }

    const provider = createOpenAICompatible({
      name: 'ocr-openai-compatible',
      baseURL,
      apiKey,
    });

    const tools = createReviewTools({
      diffContent: input.diffContent,
      reviewRulesText: input.reviewRulesText,
      contextFiles: input.contextFiles,
    });

    const agent = new Agent({
      id: `ocr-review-${input.scheme.name}`,
      name: input.scheme.name,
      instructions: input.scheme.systemPrompt,
      model: provider.chatModel(input.scheme.modelName),
      tools,
    });

    const effort = input.scheme.reasoningEffort.toLowerCase();
    const providerOptions =
      effort === 'none'
        ? undefined
        : {
            'ocr-openai-compatible': {
              reasoningEffort: effort,
            },
          };

    const result = await agent.generate(buildReviewPrompt(input), {
      maxSteps: input.scheme.maxSteps,
      structuredOutput: { schema: mastraReviewOutputSchema },
      ...(providerOptions === undefined ? {} : { providerOptions }),
    });

    const parsed = mastraReviewOutputSchema.parse(result.object);
    const usage = result.usage as
      | { inputTokens?: number; outputTokens?: number }
      | undefined;

    return {
      summary: parsed.summary,
      findings: parsed.findings,
      modelUsed: input.scheme.modelName,
      promptTokens: usage?.inputTokens ?? null,
      completionTokens: usage?.outputTokens ?? null,
      durationMs: Date.now() - startedAt,
    };
  }
}
