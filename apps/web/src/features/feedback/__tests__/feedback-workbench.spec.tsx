// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackWorkbench } from '../components/feedback-workbench';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/feedback',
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
  listIssuesApiFeedbackGet: vi.fn().mockResolvedValue({
    data: {
      items: [
        {
          id: 88,
          title: '希望减少空行误报',
          kind: 'optimization',
          module: '评审发现',
          priority: 'P1',
          status: 'pending_review',
        },
      ],
      total: 1,
      status_counts: { total: 1, pending_review: 1 },
    },
    error: undefined,
  }),
  listTargetsApiFeedbackTargetsGet: vi.fn().mockResolvedValue({
    data: { platform_enabled: true, repositories: [] },
    error: undefined,
  }),
  readIssueApiFeedbackIssueIdGet: vi.fn(),
  createIssueApiFeedbackPost: vi.fn(),
  reviewIssueApiFeedbackIssueIdReviewPost: vi.fn(),
  advanceProgressApiFeedbackIssueIdProgressPost: vi.fn(),
  postCommentApiFeedbackIssueIdCommentsPost: vi.fn(),
  retryAutomationApiFeedbackIssueIdAutomationRetryPost: vi.fn(),
  reviewFeedbackSummaryApiReviewFeedbackSummaryGet: vi.fn(),
  effectivenessApiReviewEffectivenessGet: vi.fn(),
}));

afterEach(() => {
  cleanup();
});

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe('FeedbackWorkbench', () => {
  it('渲染反馈列表并在打开弹窗空表单提交时触发校验告警', async () => {
    renderWithQuery(<FeedbackWorkbench />);

    expect(await screen.findByText('希望减少空行误报')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '提交反馈' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '提交反馈',
      }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      '反馈标题至少 2 个字符',
    );
  });
});
