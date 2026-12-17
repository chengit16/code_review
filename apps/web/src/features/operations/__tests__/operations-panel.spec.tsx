// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OperationsPanel } from '../components/operations-panel';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/operations',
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
  operationsApiOperationsGet: vi.fn().mockResolvedValue({
    data: { active_workers: 2, queued_jobs: 4 },
    error: undefined,
  }),
  operationsPerformanceApiOperationsPerformanceGet: vi.fn().mockResolvedValue({
    data: {},
    error: undefined,
  }),
  alertsApiAlertsGet: vi.fn().mockResolvedValue({
    data: { deliveries: [] },
    error: undefined,
  }),
  readApiWorkerSchedulerConfigGet: vi.fn().mockResolvedValue({
    data: { max_concurrency: 4, model_task_concurrency: 4, version: 1 },
    error: undefined,
  }),
  maintenancePreviewApiMaintenancePreviewGet: vi.fn(),
  reconciliationReportApiReconciliationGet: vi.fn(),
  serviceAddressesApiServiceAddressesGet: vi.fn(),
  listNotificationTargetsApiNotificationTargetsGet: vi.fn(),
  retryApiAlertsDeliveryIdRetryPost: vi.fn(),
  saveApiAlertsConfigPut: vi.fn(),
  saveApiWorkerSchedulerConfigPut: vi.fn(),
  maintenancePruneApiMaintenancePrunePost: vi.fn(),
  pruneOrphansApiMaintenanceOrphansPrunePost: vi.fn(),
}));

afterEach(() => {
  cleanup();
});

describe('OperationsPanel', () => {
  it('渲染四标签运维监控面板与实时运行/并发指标', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <OperationsPanel />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('active_workers')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '性能分析' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '告警与通知' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '维护与审计' })).toBeInTheDocument();
  });
});
