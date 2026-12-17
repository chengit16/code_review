// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReviewJobsTable } from '../components/review-jobs-table';

const replaceMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock, push: vi.fn() }),
  usePathname: () => '/jobs',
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
  taskSearchApiTaskSearchGet: vi.fn().mockResolvedValue({
    data: {
      items: [
        {
          id: 101,
          repository_name: 'seakoi/payments',
          mr_iid: 12,
          commit_sha: '1122334455',
          status: 'complete',
          gate_decision: 'pass',
          finding_count: 2,
          attempts: 1,
          superseded: 0,
          cancel_requested: 0,
        },
        {
          id: 102,
          repository_name: 'seakoi/gateway',
          mr_iid: 19,
          commit_sha: '6677889900',
          status: 'failed',
          gate_decision: 'blocked_failed',
          finding_count: 0,
          attempts: 2,
        },
      ],
      total: 2,
      page: 1,
      page_size: 25,
      status_counts: { total: 2, complete: 1, failed: 1 },
      feedback_counts: { pending: 1, handled: 1 },
      gate_blocked_count: 1,
    },
    error: undefined,
  }),
  listRepositoriesApiRepositoriesGet: vi.fn().mockResolvedValue({
    data: [{ id: 1, name: 'seakoi/payments' }],
    error: undefined,
  }),
  reviewAuthorsApiReviewAuthorsGet: vi.fn().mockResolvedValue({
    data: ['alice'],
    error: undefined,
  }),
  listBackfillsApiMrBackfillsGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
  retryJobApiJobsJobIdRetryPost: vi.fn(),
  batchRetryApiJobsBatchRetryPost: vi.fn(),
  cancelApiJobsJobIdCancelPost: vi.fn(),
  removeApiJobsJobIdDelete: vi.fn(),
  batchEnqueueApiRepositoriesRepositoryIdMrsBatchEnqueuePost: vi.fn(),
  enqueueApiRepositoriesRepositoryIdMrsBackfillPost: vi.fn(),
}));

afterEach(() => {
  cleanup();
  replaceMock.mockReset();
});

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe('ReviewJobsTable', () => {
  it('渲染服务端分页任务列表、快捷状态计数与批量选择栏', async () => {
    renderWithQuery(<ReviewJobsTable />);

    expect(
      (await screen.findAllByText('seakoi/payments')).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('seakoi/gateway')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /门禁阻断/ }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('选择任务 #101'));
    expect(screen.getByText(/已选择/)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /批量重新评审/ }),
    ).toBeInTheDocument();
  });
});
