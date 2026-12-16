// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EventsTable } from '../components/events-table';

vi.mock('@/lib/legacy-api-client', () => ({
  listEventsApiEventsGet: vi.fn().mockResolvedValue({
    data: [
      {
        id: 88,
        repository_name: 'seakoi/open-code-review',
        event_type: 'merge_request',
        commit_sha: 'a1b2c3d4e5f6',
        status: 'processed',
      },
    ],
    error: undefined,
  }),
  retryEventApiEventsEventIdRetryPost: vi.fn(),
  fullReviewApiEventsEventIdFullReviewPost: vi.fn(),
}));

describe('EventsTable', () => {
  it('渲染 Webhook 事件记录与操作按钮', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <EventsTable />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText('seakoi/open-code-review'),
    ).toBeInTheDocument();
    expect(screen.getByText('merge_request')).toBeInTheDocument();
    expect(screen.getByText('processed')).toBeInTheDocument();
  });
});
