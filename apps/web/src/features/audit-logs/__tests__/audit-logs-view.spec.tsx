// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuditLogsView } from '../components/audit-logs-view';

afterEach(cleanup);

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
  it('默认展示存量平台操作日志，切换标签后展示 v2 控制面审计记录', async () => {
    renderWithQuery(<AuditLogsView />);

    expect(await screen.findByText('强制放行门禁')).toBeInTheDocument();
    expect(screen.getByText('线下确认误报后放行')).toBeInTheDocument();

    const v2Tab = screen.getByRole('tab', { name: /v2 控制面审计/ });
    fireEvent.mouseDown(v2Tab, { button: 0 });
    fireEvent.click(v2Tab);
    expect(
      await screen.findByText('/api/v1/agent-reviews'),
    ).toBeInTheDocument();
    expect(screen.getByText('legacy:alice')).toBeInTheDocument();
    expect(screen.getByText('201')).toBeInTheDocument();
  });
});
