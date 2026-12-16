// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PremergeBoard } from '../components/premerge-board';

vi.mock('@/lib/legacy-api-client', () => ({
  listReviewsApiPremergeReviewsGet: vi.fn().mockResolvedValue({
    data: [
      {
        id: 301,
        repository_name: 'seakoi/core-service',
        mr_iid: 77,
        title: 'feat: 补齐幂等校验',
        source_branch: 'feat/idempotent',
        target_branch: 'main',
        status: 'passed',
        gate_decision: 'pass',
      },
    ],
    error: undefined,
  }),
  reviewDetailApiPremergeReviewsReviewIdGet: vi.fn(),
  retryReviewApiPremergeReviewsReviewIdRetryPost: vi.fn(),
  cancelReviewApiPremergeReviewsReviewIdCancelPost: vi.fn(),
}));

describe('PremergeBoard', () => {
  it('渲染预合入评审列表与门禁状态', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <PremergeBoard />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText('seakoi/core-service !77'),
    ).toBeInTheDocument();
    expect(screen.getByText('feat: 补齐幂等校验')).toBeInTheDocument();
    expect(screen.getByText('pass')).toBeInTheDocument();
  });
});
