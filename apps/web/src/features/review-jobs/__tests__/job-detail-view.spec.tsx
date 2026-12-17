// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobDetailView } from '../components/job-detail-view';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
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
  getJobApiJobsJobIdGet: vi.fn().mockResolvedValue({
    data: {
      id: 99,
      repository_id: 1,
      repository_name: 'seakoi/open-code-review',
      source: 'premerge',
      mr_iid: 88,
      mr_state: 'opened',
      mr_url: 'https://gitlab.example.com/seakoi/ocr/-/merge_requests/88',
      target_branch: 'main',
      commit_sha: '9f8e7d6c5b4a',
      commit_author: 'alice',
      status: 'complete',
      attempts: 1,
      gitlab_gate: {
        decision: 'blocked_findings',
        sync_status: 'synced',
        block_reason: '存在高危安全问题',
      },
      result: {
        comments: [
          {
            file: 'src/query.ts',
            line: 12,
            severity: 'high',
            title: '存在拼接 SQL 风险',
            message: '请改为参数化查询',
          },
        ],
      },
      delivery: { status: 'sent', attempts: 1 },
      changed_files: JSON.stringify([{ path: 'src/query.ts' }]),
    },
    error: undefined,
  }),
  taskNeighborsApiJobsJobIdNeighborsGet: vi.fn().mockResolvedValue({
    data: { previous_id: 98, next_id: 100 },
    error: undefined,
  }),
  listRepositoriesApiRepositoriesGet: vi.fn().mockResolvedValue({
    data: [{ id: 1, name: 'seakoi/open-code-review' }],
    error: undefined,
  }),
  getEligibilityApiJobsJobIdRecoveryEligibilityGet: vi.fn().mockResolvedValue({
    data: { eligible: false, reason: '无失败文件' },
    error: undefined,
  }),
  historyApiJobsJobIdRecoveriesGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
  deliveriesApiJobsJobIdRecoveryDeliveriesGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
  comparisonApiJobsJobIdComparisonGet: vi.fn(),
  retryJobApiJobsJobIdRetryPost: vi.fn(),
  cancelApiJobsJobIdCancelPost: vi.fn(),
  removeApiJobsJobIdDelete: vi.fn(),
  retryNotificationApiJobsJobIdNotificationRetryPost: vi.fn(),
  postResyncApiJobsJobIdGitlabGateResyncPost: vi.fn(),
  postOverrideApiJobsJobIdGitlabGateOverridePost: vi.fn(),
  postRevokeOverrideApiJobsJobIdGitlabGateRevokeOverridePost: vi.fn(),
  prepareApiJobsJobIdGitlabPublicationsPreparePost: vi.fn(),
  retryApiGitlabPublicationsPublicationIdRetryPost: vi.fn(),
  putApiJobsJobIdFindingFeedbackFindingIdPut: vi.fn(),
  clearApiJobsJobIdFindingFeedbackFindingIdDelete: vi.fn(),
  createApiJobsJobIdRecoveriesPost: vi.fn(),
  setBudgetApiJobsJobIdRecoveryBudgetPut: vi.fn(),
  requestCancelApiReviewRecoveriesRecoveryIdCancelPost: vi.fn(),
  retrySupplementApiRecoveryDeliveriesDeliveryIdRetryPost: vi.fn(),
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

describe('JobDetailView', () => {
  it('展示四标签详情、门禁状态并支持切换执行与历史标签', async () => {
    renderWithQuery(<JobDetailView jobId={99} />);

    expect(
      await screen.findByText(/任务 #99 · seakoi\/open-code-review/),
    ).toBeInTheDocument();
    expect(screen.getByText('存在阻断发现')).toBeInTheDocument();
    expect(screen.getByText('存在拼接 SQL 风险')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /文件与历史/ }));
    expect(await screen.findByText('src/query.ts')).toBeInTheDocument();
  });
});
