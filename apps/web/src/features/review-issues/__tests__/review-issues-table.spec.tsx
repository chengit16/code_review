// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReviewIssuesTable } from '../components/review-issues-table';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/issues',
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
      status_counts: { open: 1, merged: 0 },
    },
    error: undefined,
  }),
  listRepositoriesApiRepositoriesGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
  issueDetailApiReviewIssuesIssueIdGet: vi.fn(),
  updateIssueApiReviewIssuesIssueIdPatch: vi.fn(),
  batchUpdateIssuesApiReviewIssuesBatchUpdatePost: vi.fn(),
  mergeIssueApiReviewIssuesIssueIdMergePost: vi.fn(),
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

describe('ReviewIssuesTable', () => {
  it('渲染跨任务去重待跟进问题列表并支持多选批量流转', async () => {
    renderWithQuery(<ReviewIssuesTable />);

    expect(await screen.findByText('失租后未中止子进程')).toBeInTheDocument();
    expect(screen.getByText('src/lease.py')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('选择问题 #301'));
    expect(
      screen.getByRole('button', { name: '批量标为已修复' }),
    ).toBeInTheDocument();
  });
});
