// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { FeedbackWorkbench } from '../components/feedback-workbench';

vi.mock('@/lib/legacy-api-client', () => ({
  listIssuesApiFeedbackGet: vi.fn().mockResolvedValue({
    data: {
      items: [
        {
          id: 88,
          title: '希望减少空行误报',
          kind: 'optimization',
          module: '评审发现',
          priority: 'P1',
          status: 'open',
        },
      ],
      total: 1,
    },
    error: undefined,
  }),
  reviewFeedbackSummaryApiReviewFeedbackSummaryGet: vi.fn().mockResolvedValue({
    data: [
      {
        repository_name: 'seakoi/api',
        helpful: 12,
        false_positive: 2,
        ignored: 1,
      },
    ],
    error: undefined,
  }),
  effectivenessApiReviewEffectivenessGet: vi.fn().mockResolvedValue({
    data: { window_days: 14, coverage_rate: 0.96 },
    error: undefined,
  }),
  createIssueApiFeedbackPost: vi.fn(),
}));

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe('FeedbackWorkbench', () => {
  it('渲染反馈列表并在空表单提交时触发校验告警', async () => {
    renderWithQuery(<FeedbackWorkbench />);

    expect(await screen.findByText('希望减少空行误报')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '提交反馈' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      '反馈标题至少 2 个字符',
    );
  });
});
