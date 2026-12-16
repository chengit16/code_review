// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ReviewJobsTable } from '../components/review-jobs-table';

vi.mock('@/lib/legacy-api-client', () => ({
  listJobsApiJobsGet: vi.fn().mockResolvedValue({
    data: [
      {
        id: 101,
        repository_name: 'seakoi/payments',
        mr_iid: 12,
        commit_sha: '1122334455',
        list_status: 'succeeded',
        gate_decision: 'pass',
      },
      {
        id: 102,
        repository_name: 'seakoi/gateway',
        mr_iid: 19,
        commit_sha: '6677889900',
        list_status: 'failed',
        gate_decision: 'block',
      },
    ],
    error: undefined,
  }),
  getJobApiJobsJobIdGet: vi.fn(),
  retryJobApiJobsJobIdRetryPost: vi.fn(),
}));

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe('ReviewJobsTable', () => {
  it('渲染任务列表并支持按仓库关键字筛选', async () => {
    renderWithQuery(<ReviewJobsTable />);

    expect(await screen.findByText('seakoi/payments')).toBeInTheDocument();
    expect(screen.getByText('seakoi/gateway')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('搜索仓库或提交'), {
      target: { value: 'gateway' },
    });
    expect(screen.queryByText('seakoi/payments')).not.toBeInTheDocument();
    expect(screen.getByText('seakoi/gateway')).toBeInTheDocument();
  });
});
