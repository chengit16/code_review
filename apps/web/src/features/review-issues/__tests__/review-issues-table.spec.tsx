// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ReviewIssuesTable } from '../components/review-issues-table';

vi.mock('@/lib/legacy-api-client', () => ({
  listIssuesApiReviewIssuesGet: vi.fn().mockResolvedValue({
    data: {
      items: [
        {
          id: 301,
          repository_name: 'seakoi/worker',
          path: 'src/lease.py',
          title: '失租后未中止子进程',
          severity: 'critical',
          status: 'open',
        },
      ],
      total: 1,
      page: 1,
      page_size: 20,
    },
    error: undefined,
  }),
  issueDetailApiReviewIssuesIssueIdGet: vi.fn(),
  updateIssueApiReviewIssuesIssueIdPatch: vi.fn(),
}));

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe('ReviewIssuesTable', () => {
  it('渲染跨任务去重待跟进问题列表', async () => {
    renderWithQuery(<ReviewIssuesTable />);

    expect(await screen.findByText('失租后未中止子进程')).toBeInTheDocument();
    expect(screen.getByText('src/lease.py')).toBeInTheDocument();
  });
});
