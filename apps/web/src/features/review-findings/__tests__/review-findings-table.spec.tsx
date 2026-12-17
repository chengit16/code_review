// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReviewFindingsTable } from '../components/review-findings-table';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/findings',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/components/layout/workspace-shell', () => ({
  useWorkspaceSession: () => ({
    mode: 'dev',
    role: 'admin',
    canEdit: true,
    canOperate: true,
    canDelete: true,
    canFeedback: true,
    username: 'admin',
  }),
}));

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
  listRepositoriesApiRepositoriesGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
  reviewAuthorsApiReviewAuthorsGet: vi.fn().mockResolvedValue({
    data: ['alice'],
    error: undefined,
  }),
  detailApiReviewFindingsFindingIdGet: vi.fn(),
  putApiJobsJobIdFindingFeedbackFindingIdPut: vi.fn(),
  clearApiJobsJobIdFindingFeedbackFindingIdDelete: vi.fn(),
  batchApiReviewFindingsBatchFeedbackPost: vi.fn(),
}));

afterEach(() => {
  cleanup();
});

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe('ReviewFindingsTable', () => {
  it('渲染待处置 Findings 列表并支持勾选弹出批量操作条', async () => {
    renderWithQuery(<ReviewFindingsTable />);

    expect(
      await screen.findByText('JWT 校验缺少过期时间边界检查'),
    ).toBeInTheDocument();
    expect(screen.getByText('src/auth.ts:42')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('选择发现 f-901'));
    expect(
      screen.getByRole('button', { name: '批量标为误报' }),
    ).toBeInTheDocument();
  });
});
