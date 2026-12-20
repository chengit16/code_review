// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReviewRulesEditor } from '../components/review-rules-editor';

const navigation = vi.hoisted(() => ({
  replace: vi.fn(),
  searchParams: new URLSearchParams(
    'draft_path=src/auth.ts&draft_rule=禁止明文记录令牌',
  ),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation,
  usePathname: () => '/review-rules',
  useSearchParams: () => navigation.searchParams,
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
  listReviewRulesApiReviewRulesGet: vi.fn().mockResolvedValue({
    data: {
      global: {
        include: ['src/**/*'],
        exclude: [],
        rules: [
          {
            path: 'apps/api/**/*.ts',
            rule: '检查事务边界与幂等键',
            merge_system_rule: true,
          },
        ],
      },
      repositories: [],
    },
    error: undefined,
  }),
  listRepositoriesApiRepositoriesGet: vi.fn().mockResolvedValue({
    data: [{ id: 1, name: 'open-code-review' }],
    error: undefined,
  }),
  globalRuleRevisionsApiReviewRulesGlobalRevisionsGet: vi
    .fn()
    .mockResolvedValue({
      data: [{ id: 12, actor: 'admin', created_at: '2026-12-17' }],
      error: undefined,
    }),
  repositoryRuleRevisionsApiReviewRulesRepositoriesRepositoryIdRevisionsGet:
    vi.fn(),
  listRulePreviewsApiRepositoriesRepositoryIdRulePreviewsGet: vi
    .fn()
    .mockResolvedValue({
      data: [],
      error: undefined,
    }),
  putGlobalReviewRuleApiReviewRulesGlobalPut: vi.fn(),
  putRepositoryReviewRuleApiReviewRulesRepositoriesRepositoryIdPut: vi.fn(),
  deleteGlobalReviewRuleApiReviewRulesGlobalDelete: vi.fn(),
  deleteRepositoryReviewRuleApiReviewRulesRepositoriesRepositoryIdDelete:
    vi.fn(),
  restoreGlobalRuleApiReviewRulesGlobalRevisionsRevisionIdRestorePost: vi.fn(),
  restoreRepositoryRuleApiReviewRulesRepositoriesRepositoryIdRevisionsRevisionIdRestorePost:
    vi.fn(),
  enqueueRulePreviewApiRepositoriesRepositoryIdRulePreviewsPost: vi.fn(),
}));

afterEach(() => {
  cleanup();
});

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

describe('ReviewRulesEditor', () => {
  it('加载全局规则并从 URL draft 参数自动预填沉淀草稿', async () => {
    const { rerender } = renderWithQuery(<ReviewRulesEditor />);

    expect(
      await screen.findByDisplayValue('apps/api/**/*.ts'),
    ).toBeInTheDocument();
    expect(await screen.findByDisplayValue('src/auth.ts')).toBeInTheDocument();
    expect(navigation.replace).toHaveBeenCalledWith('/review-rules', {
      scroll: false,
    });
    navigation.searchParams = new URLSearchParams();
    rerender(<ReviewRulesEditor />);

    expect(screen.getByDisplayValue('src/auth.ts')).toBeInTheDocument();
    expect(screen.getByDisplayValue('禁止明文记录令牌')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /版本历史/ }));
    expect(await screen.findByText('版本 #12')).toBeInTheDocument();
  });
});
