// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { AgentReviewDetailResponseDto } from '@/lib/api-client';
import { ShadowComparisonPanel } from '../components/shadow-comparison-panel';

vi.mock('@/lib/legacy-api-client', () => ({
  getJobApiJobsJobIdGet: vi.fn().mockResolvedValue({
    data: {
      id: 99,
      effective_status: 'succeeded',
      gate_decision: 'pass',
      effective_document: {
        findings: [
          {
            finding_id: 'legacy-1',
            path: 'src/query.ts',
            start_line: 12,
            severity: 'high',
            content: '存量 OCR 提示存在拼接 SQL 风险',
          },
        ],
      },
    },
    error: undefined,
  }),
}));

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe('ShadowComparisonPanel', () => {
  it('并排渲染 Mastra v2 与存量 Python 任务 Findings', async () => {
    const run: AgentReviewDetailResponseDto = {
      id: 'run-1',
      schemeId: 'scheme-1',
      repositoryPath: 'seakoi/open-code-review',
      mrIid: 45,
      commitSha: 'abcdef123456',
      sourceBranch: 'feat/x',
      targetBranch: 'main',
      diffContent: '+sql',
      mode: 'SHADOW',
      status: 'SUCCEEDED',
      legacyJobId: '99',
      summary: '发现 1 项问题',
      errorMessage: null,
      modelUsed: 'gpt-5.4',
      promptTokens: 100,
      completionTokens: 50,
      durationMs: 220,
      publicationStatus: 'SKIPPED',
      publicationMessage: null,
      publishedAt: null,
      workerId: 'w-1',
      leaseExpiresAt: null,
      startedAt: null,
      finishedAt: null,
      createdAt: '2026-12-17T00:00:00.000Z',
      updatedAt: '2026-12-17T00:00:00.000Z',
      findingCount: 1,
      findings: [
        {
          id: 'f-1',
          runId: 'run-1',
          filePath: 'src/query.ts',
          lineStart: 12,
          lineEnd: 12,
          severity: 'HIGH',
          category: 'security',
          title: '禁止使用 $queryRawUnsafe',
          description: '存在 SQL 注入风险',
          suggestion: '改用 $queryRaw',
          confidence: 0.92,
          createdAt: '2026-12-17T00:00:00.000Z',
        },
      ],
    };

    renderWithQuery(<ShadowComparisonPanel legacyJobId={99} run={run} />);

    expect(screen.getByText('Mastra v2（Shadow）')).toBeInTheDocument();
    expect(screen.getByText('禁止使用 $queryRawUnsafe')).toBeInTheDocument();
    expect(
      await screen.findByText('存量 OCR 提示存在拼接 SQL 风险'),
    ).toBeInTheDocument();
    expect(screen.getByText('门禁: pass')).toBeInTheDocument();
  });
});
