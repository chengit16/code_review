// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ReviewFindingsTable } from '../components/review-findings-table';

vi.mock('@/lib/legacy-api-client', () => ({
  listingApiReviewFindingsGet: vi.fn().mockResolvedValue({
    data: {
      items: [
        {
          finding_id: 'f-901',
          job_id: 501,
          repository_name: 'seakoi/core-api',
          path: 'src/auth.ts',
          start_line: 42,
          severity: 'high',
          summary: 'JWT 校验缺少过期时间边界检查',
          handling: 'pending',
        },
      ],
      total: 1,
      page: 1,
      page_size: 20,
    },
    error: undefined,
  }),
  detailApiReviewFindingsFindingIdGet: vi.fn(),
  putApiJobsJobIdFindingFeedbackFindingIdPut: vi.fn(),
  clearApiJobsJobIdFindingFeedbackFindingIdDelete: vi.fn(),
}));

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe('ReviewFindingsTable', () => {
  it('渲染待处置 Findings 列表与分页信息', async () => {
    renderWithQuery(<ReviewFindingsTable />);

    expect(
      await screen.findByText('JWT 校验缺少过期时间边界检查'),
    ).toBeInTheDocument();
    expect(screen.getByText('src/auth.ts:42')).toBeInTheDocument();
    expect(screen.getByText('共 1 条 · 第 1 / 1 页')).toBeInTheDocument();
  });
});
