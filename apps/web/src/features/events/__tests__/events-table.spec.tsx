// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventsTable } from '../components/events-table';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/events',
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
  searchApiEventSearchGet: vi.fn().mockResolvedValue({
    data: {
      items: [
        {
          id: 88,
          repository_name: 'seakoi/open-code-review',
          mr_iid: 42,
          merge_sha: 'a1b2c3d4e5f6',
          latest_job_id: 99,
          created_at: '2026-12-17T08:00:00Z',
          status: 'done',
        },
      ],
      total: 1,
      page: 1,
      page_size: 25,
      status_counts: { total: 1, done: 1 },
    },
    error: undefined,
  }),
  listRepositoriesApiRepositoriesGet: vi.fn().mockResolvedValue({
    data: [{ id: 1, name: 'seakoi/open-code-review' }],
    error: undefined,
  }),
  retryEventApiEventsEventIdRetryPost: vi.fn(),
  fullReviewApiEventsEventIdFullReviewPost: vi.fn(),
}));

afterEach(() => {
  cleanup();
});

describe('EventsTable', () => {
  it('渲染服务端事件检索列表与快捷状态计数', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <EventsTable />
      </QueryClientProvider>,
    );

    expect(
      (await screen.findAllByText('seakoi/open-code-review')).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText(/MR !\d+ · 事件 #\d+/)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: '最新任务 #99' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('已处理').length).toBeGreaterThan(0);
  });
});
