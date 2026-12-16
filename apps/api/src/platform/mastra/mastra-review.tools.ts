import { createTool } from '@mastra/core/tools';
import { z } from 'zod';

export interface ReviewContextFile {
  path: string;
  content: string;
}

export interface ChangedFileSummary {
  path: string;
  addedLines: number;
  removedLines: number;
}

/** 从 unified diff 中解析变更文件与增删行统计，供 Agent 多步规划使用。 */
export function parseChangedFilesFromDiff(
  diffContent: string,
): ChangedFileSummary[] {
  const summaries = new Map<string, ChangedFileSummary>();
  let currentPath: string | null = null;

  for (const line of diffContent.split('\n')) {
    const fileMatch = /^\+\+\+\s+(?:b\/)?(.+)$/.exec(line);
    if (fileMatch?.[1] !== undefined) {
      const normalized = fileMatch[1].trim();
      if (normalized !== '/dev/null') {
        currentPath = normalized;
        if (!summaries.has(normalized)) {
          summaries.set(normalized, {
            path: normalized,
            addedLines: 0,
            removedLines: 0,
          });
        }
      }
      continue;
    }
    if (currentPath === null) continue;
    const item = summaries.get(currentPath);
    if (item === undefined) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) {
      item.addedLines += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      item.removedLines += 1;
    }
  }

  return [...summaries.values()];
}

/**
 * 为单次 Mastra 代码评审任务构造只读上下文工具集：
 * - listChangedFiles：列出本次变更文件及增删行规模；
 * - readContextFile：按文件路径与行范围读取完整上下文（避免仅看 diff 误报）；
 * - getReviewRules：读取仓库级与全局评审规则。
 */
export function createReviewTools(input: {
  diffContent: string;
  reviewRulesText: string | null;
  contextFiles: ReviewContextFile[];
}) {
  const changedFiles = parseChangedFilesFromDiff(input.diffContent);
  const fileMap = new Map(
    input.contextFiles.map((file) => [file.path.replace(/^\/+/, ''), file]),
  );

  const listChangedFiles = createTool({
    id: 'list-changed-files',
    description:
      '列出当前提交或 MR 变更的文件路径及增删行数，用于规划审查顺序。',
    inputSchema: z.object({}),
    outputSchema: z.object({
      files: z.array(
        z.object({
          path: z.string(),
          addedLines: z.number().int(),
          removedLines: z.number().int(),
        }),
      ),
      availableContextPaths: z.array(z.string()),
    }),
    execute: async () => ({
      files: changedFiles,
      availableContextPaths: [...fileMap.keys()],
    }),
  });

  const readContextFile = createTool({
    id: 'read-context-file',
    description:
      '按路径与可选行号区间读取变更文件的上下文代码，带行号返回以核验函数定义、调用链和边界校验。',
    inputSchema: z.object({
      filePath: z.string().min(1),
      startLine: z.number().int().positive().optional(),
      endLine: z.number().int().positive().optional(),
    }),
    outputSchema: z.object({
      found: z.boolean(),
      filePath: z.string(),
      excerpt: z.string(),
    }),
    execute: async (context) => {
      const normalized = context.filePath.trim().replace(/^\/+/, '');
      const file = fileMap.get(normalized);
      if (file === undefined) {
        return {
          found: false,
          filePath: normalized,
          excerpt: '未提供该文件的上下文快照，请基于 diff 谨慎判断。',
        };
      }
      const lines = file.content.split('\n');
      const start = Math.max(1, context.startLine ?? 1);
      const end = Math.min(lines.length, context.endLine ?? start + 120);
      const numbered = lines
        .slice(start - 1, end)
        .map((text, idx) => `${start + idx}: ${text}`)
        .join('\n');
      return {
        found: true,
        filePath: normalized,
        excerpt: numbered,
      };
    },
  });

  const getReviewRules = createTool({
    id: 'get-review-rules',
    description: '读取当前仓库及全局生效的代码评审规范与重点关注项。',
    inputSchema: z.object({}),
    outputSchema: z.object({
      hasCustomRules: z.boolean(),
      rulesText: z.string(),
    }),
    execute: async () => ({
      hasCustomRules:
        input.reviewRulesText !== null &&
        input.reviewRulesText.trim().length > 0,
      rulesText:
        input.reviewRulesText?.trim() ||
        '未提供仓库自定义规则，按通用安全、并发一致性、空值边界与可维护性标准审查。',
    }),
  });

  return {
    listChangedFiles,
    readContextFile,
    getReviewRules,
  };
}
