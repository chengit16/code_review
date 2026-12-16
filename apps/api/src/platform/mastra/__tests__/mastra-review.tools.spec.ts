import { describe, expect, it } from 'vitest';
import {
  createReviewTools,
  parseChangedFilesFromDiff,
} from '../mastra-review.tools';

describe('Mastra 只读评审工具集', () => {
  const sampleDiff = [
    'diff --git a/src/service.ts b/src/service.ts',
    '--- a/src/service.ts',
    '+++ b/src/service.ts',
    '@@ -1,2 +1,3 @@',
    ' export const a = 1;',
    '-export const b = 2;',
    '+export const b = 3;',
    '+export const c = 4;',
  ].join('\n');

  it('从 unified diff 解析变更文件与增删行统计', () => {
    const files = parseChangedFilesFromDiff(sampleDiff);
    expect(files).toEqual([
      { path: 'src/service.ts', addedLines: 2, removedLines: 1 },
    ]);
  });

  it('listChangedFiles、readContextFile 与 getReviewRules 返回结构化上下文', async () => {
    const tools = createReviewTools({
      diffContent: sampleDiff,
      reviewRulesText: '所有外部入参必须经 Zod 校验。',
      contextFiles: [
        {
          path: '/src/service.ts',
          content: 'line1\nline2\nline3\nline4',
        },
      ],
    });

    const listExec = tools.listChangedFiles.execute;
    const readExec = tools.readContextFile.execute;
    const rulesExec = tools.getReviewRules.execute;
    if (!listExec || !readExec || !rulesExec) {
      throw new Error('预期 Mastra 工具均注册了 execute 处理器');
    }

    const listed = await listExec({});
    expect(listed.files).toHaveLength(1);
    expect(listed.availableContextPaths).toEqual(['src/service.ts']);

    const slice = await readExec({
      filePath: 'src/service.ts',
      startLine: 2,
      endLine: 3,
    });
    expect(slice.found).toBe(true);
    expect(slice.excerpt).toBe('2: line2\n3: line3');

    const missing = await readExec({
      filePath: 'src/unknown.ts',
    });
    expect(missing.found).toBe(false);

    const rules = await rulesExec({});
    expect(rules.hasCustomRules).toBe(true);
    expect(rules.rulesText).toContain('Zod');
  });
});
