// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuditLogsView } from '../components/audit-logs-view';

import { ControlPlaneAuditView } from '../components/control-plane-audit-view';

afterEach(cleanup);

vi.mock('next/navigation', () => ({
  usePathname: () => '/audit-logs',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/api-client', () => ({
  listAuditEvents: vi.fn().mockResolvedValue({
    data: {
      items: [
        {
          id: 'ae-1',
          requestId: 'req-1',
          actorId: 'legacy:alice',
          method: 'POST',
          path: '/api/v1/agent-reviews',
          statusCode: 201,
          ip: '127.0.0.1',
          durationMs: 18,
          createdAt: '2026-12-17T00:00:00.000Z',
        },
      ],
      page: 1,
      pageSize: 30,
      total: 1,
    },
    error: undefined,
  }),
}));

vi.mock('@/lib/legacy-api-client', () => ({
  listAuditLogsApiAuditLogsGet: vi.fn().mockResolvedValue({
    data: {
      items: [
        {
          id: 101,
          created_at: '2026-12-17 09:00:00',
          actor_name: 'admin',
          actor_role: 'admin',
          client_ip: '10.0.0.1',
          category: 'gate',
          category_label: '合并门禁',
          action: 'gate_override',
          action_label: '强制放行门禁',
          object_type_label: '评审任务',
          object_id: 88,
          summary: '线下确认误报后放行',
          outcome: 'success',
        },
      ],
      total: 1,
    },
    error: undefined,
  }),
  configHistorySearchApiConfigHistorySearchGet: vi.fn().mockResolvedValue({
    data: { items: [], total: 0 },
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

describe('AuditLogsView', () => {
  it('默认展示 8781 操作日志的列和内容', async () => {
    renderWithQuery(<AuditLogsView />);

    expect(await screen.findByText('强制放行门禁')).toBeInTheDocument();
    expect(screen.getByText('线下确认误报后放行')).toBeInTheDocument();

    expect(
      screen.getByRole('columnheader', { name: '对象' }),
    ).toBeInTheDocument();
  });

  it('在独立页面保留 v2 控制面审计记录', async () => {
    renderWithQuery(<ControlPlaneAuditView />);
    expect(
      await screen.findByText('/api/v1/agent-reviews'),
    ).toBeInTheDocument();
    expect(screen.getByText('legacy:alice')).toBeInTheDocument();
    expect(screen.getByText('201')).toBeInTheDocument();
  });
});
