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
    data: {
      execution_jobs: { queued: 2, running: 1 },
      jobs: { failed: 0, partial: 1 },
      deliveries: { sent: 12, failed: 0 },
      disk_free_bytes: 50 * 1024 ** 3,
      backup: {
        healthy: true,
        age_seconds: 1800,
        last_at: '2026-12-17T08:00:00Z',
      },
      alerts: [],
      scheduler: {
        running_model_tasks: 1,
        applied_concurrency: 4,
        config_version: 2,
        worker_nodes: [
          {
            worker_id: 'worker-01',
            host_label: 'mac-mini',
            pid: 1234,
            alive: true,
            heartbeat_age_seconds: 3,
          },
        ],
      },
    },
    error: undefined,
  }),
  operationsPerformanceApiOperationsPerformanceGet: vi.fn().mockResolvedValue({
    data: {},
    error: undefined,
  }),
  alertsApiAlertsGet: vi.fn().mockResolvedValue({
    data: {
      config: { enabled: false, target_id: null, queue_minutes: 15 },
      deliveries: [],
    },
    error: undefined,
  }),
  readApiWorkerSchedulerConfigGet: vi.fn().mockResolvedValue({
    data: { model_task_concurrency: 4, version: 2 },
    error: undefined,
  }),
  maintenancePreviewApiMaintenancePreviewGet: vi.fn(),
  reconciliationReportApiReconciliationGet: vi.fn(),
  serviceAddressesApiServiceAddressesGet: vi.fn(),
  deploymentApiDeploymentSummaryGet: vi.fn(),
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
  it('渲染四标签运维监控面板与中文语义化运行指标', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <OperationsPanel />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('初审排队')).toBeInTheDocument();
    expect(screen.getByText('worker-01')).toBeInTheDocument();
    expect(screen.getByText('模型任务并发设置')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '性能分析' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '告警与通知' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '维护与审计' })).toBeInTheDocument();
  });
});
