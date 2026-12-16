// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { OverviewDashboard } from '../components/overview-dashboard';

vi.mock('@/lib/legacy-api-client', () => ({
  healthApiHealthGet: vi.fn().mockResolvedValue({
    data: { status: 'ok', auth_mode: 'users', worker: 'running' },
    error: undefined,
  }),
  overviewApiOverviewGet: vi.fn().mockResolvedValue({
    data: {
      summary: {
        repositories: 6,
        queued: 2,
        running: 1,
        complete: 42,
        attention: 3,
        historical_failed: 1,
        notification_failed: 0,
        total: 48,
      },
      todo: { events_attention: 1, premerge_failed: 0, premerge_partial: 0 },
      issue_todo: {
        open_count: 7,
        severity_counts: {
          critical: 1,
          high: 2,
          medium: 3,
          low: 1,
          unclassified: 0,
        },
      },
      recent: [
        {
          id: 501,
          repository_name: 'seakoi/core-api',
          commit_sha: 'abcdef123456',
          list_status: 'succeeded',
          gate_decision: 'pass',
        },
      ],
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

describe('OverviewDashboard', () => {
  it('渲染健康状态、KPI 汇总与最近评审任务', async () => {
    renderWithQuery(<OverviewDashboard />);

    expect(await screen.findByText('存量 API: ok')).toBeInTheDocument();
    expect(screen.getByText('Python Worker: running')).toBeInTheDocument();
    expect(await screen.findByText('seakoi/core-api')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText('严重 1')).toBeInTheDocument();
  });
});
