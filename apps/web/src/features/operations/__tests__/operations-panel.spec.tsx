// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OperationsPanel } from '../components/operations-panel';

vi.mock('@/lib/legacy-api-client', () => ({
  operationsApiOperationsGet: vi.fn().mockResolvedValue({
    data: { active_workers: 2, queued_jobs: 4 },
    error: undefined,
  }),
  alertsApiAlertsGet: vi.fn().mockResolvedValue({
    data: { deliveries: [] },
    error: undefined,
  }),
  readApiWorkerSchedulerConfigGet: vi.fn().mockResolvedValue({
    data: { max_concurrency: 4, poll_interval_seconds: 5 },
    error: undefined,
  }),
  retryApiAlertsDeliveryIdRetryPost: vi.fn(),
}));

describe('OperationsPanel', () => {
  it('渲染运维监控标签页与实时运行指标', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <OperationsPanel />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('active_workers')).toBeInTheDocument();
    expect(screen.getByText('告警投递')).toBeInTheDocument();
    expect(screen.getByText('调度器配置')).toBeInTheDocument();
  });
});
