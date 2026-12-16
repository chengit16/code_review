// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ReviewMetricsBar } from '../components/review-metrics-bar';

vi.mock('@/lib/api-client', () => ({
  getAgentReviewMetrics: vi.fn().mockResolvedValue({
    data: {
      totalRuns: 25,
      shadowRuns: 20,
      primaryRuns: 5,
      queuedRuns: 1,
      runningRuns: 0,
      succeededRuns: 23,
      failedRuns: 1,
      successRate: 0.9583,
      avgDurationMs: 1420,
      totalFindings: 46,
      avgFindingsPerRun: 2,
      totalPromptTokens: 12000,
      totalCompletionTokens: 3500,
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

describe('ReviewMetricsBar', () => {
  it('渲染 Mastra 切流准入关键指标', async () => {
    renderWithQuery(<ReviewMetricsBar />);

    expect(await screen.findByText('96%')).toBeInTheDocument();
    expect(screen.getByText('1420 ms')).toBeInTheDocument();
    expect(screen.getByText('Shadow 20 · Primary 5')).toBeInTheDocument();
  });
});
