// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { OverviewDashboard } from '../components/overview-dashboard';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/legacy-api-client', () => ({
  listModelProfilesApiModelProfilesGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
  findingsApiReviewEffectivenessFindingsGet: vi.fn(),
  failuresApiReviewEffectivenessFailuresGet: vi.fn(),
  failedCommentsApiReviewEffectivenessPublicationFailuresGet: vi.fn(),
  healthApiHealthGet: vi.fn().mockResolvedValue({
    data: { status: 'ok', auth_mode: 'users', worker: 'running' },
    error: undefined,
  }),
  listRepositoriesApiRepositoriesGet: vi.fn().mockResolvedValue({
    data: [{ id: 1, name: 'seakoi/core-api' }],
    error: undefined,
  }),
  effectivenessApiReviewEffectivenessGet: vi.fn().mockResolvedValue({
    data: {
      days: 7,
      quality: {
        summary: {
          total: 10,
          helpful: 6,
          false_positive: 1,
          ignored: 1,
          unmarked: 2,
        },
        trend: [
          {
            day: '2026-12-16',
            total: 10,
            helpful: 6,
            false_positive: 1,
            ignored: 1,
            unmarked: 2,
          },
        ],
        categories: [],
        projects: [
          {
            id: 1,
            name: 'seakoi/core-api',
            total: 10,
            helpful: 6,
            false_positive: 1,
            ignored: 1,
            unmarked: 2,
          },
        ],
      },
      dashboard: {
        current: {
          completion: { numerator: 9, denominator: 10 },
          publication: { numerator: 8, denominator: 10 },
          helpful: { numerator: 6, denominator: 7 },
          feedback: { numerator: 8, denominator: 10 },
          coverage: { numerator: 18, denominator: 20 },
        },
        previous: {
          completion: { numerator: 8, denominator: 10 },
          publication: { numerator: 8, denominator: 10 },
          helpful: { numerator: 5, denominator: 7 },
          feedback: { numerator: 7, denominator: 10 },
          coverage: { numerator: 18, denominator: 20 },
        },
        timings: [{ key: 'elapsed', samples: 9, p50: 45, p90: 120 }],
      },
    },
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
  it('渲染 1:1 项目总览、核心比率环比、反馈趋势与最近评审任务', async () => {
    renderWithQuery(<OverviewDashboard />);

    expect(await screen.findByText('API: ok')).toBeInTheDocument();
    expect(screen.getByText('Worker: 运行中')).toBeInTheDocument();
    expect(await screen.findByText('评审完成率')).toBeInTheDocument();
    expect(screen.getAllByText('90%').length).toBeGreaterThan(0);
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText('严重 1')).toBeInTheDocument();
    expect(screen.getAllByText('seakoi/core-api').length).toBeGreaterThan(0);
  });
});
