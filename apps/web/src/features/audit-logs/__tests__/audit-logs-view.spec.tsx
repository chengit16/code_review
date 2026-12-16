// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AuditLogsView } from '../components/audit-logs-view';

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
    data: { items: [], total: 0 },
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
  it('展示 v2 控制面持久化审计记录', async () => {
    renderWithQuery(<AuditLogsView />);

    expect(
      await screen.findByText('/api/v1/agent-reviews'),
    ).toBeInTheDocument();
    expect(screen.getByText('legacy:alice')).toBeInTheDocument();
    expect(screen.getByText('201')).toBeInTheDocument();
  });
});
