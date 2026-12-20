// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RepositoriesTable } from '../components/repositories-table';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/repositories',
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
  listRepositoriesApiRepositoriesGet: vi.fn().mockResolvedValue({
    data: [
      {
        id: 7,
        name: 'open-code-review',
        gitlab_project_path: 'seakoi/open-code-review',
        default_branch: 'main',
        enabled: true,
        webhook_url: 'https://ocr.internal/webhooks/gitlab/7',
      },
    ],
    error: undefined,
  }),
  repositoryReadinessApiRepositoryReadinessGet: vi.fn().mockResolvedValue({
    data: [{ repository_id: 7, status: 'ready' }],
    error: undefined,
  }),
  serviceAddressesApiServiceAddressesGet: vi.fn().mockResolvedValue({
    data: { webhook_url: 'https://ocr.internal/webhooks/gitlab' },
    error: undefined,
  }),
  listModelProfilesApiModelProfilesGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
  listNotificationTargetsApiNotificationTargetsGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
  readCatalogApiAgentCapabilitiesGet: vi.fn().mockResolvedValue({
    data: { schemes: [] },
    error: undefined,
  }),
  reviewFeedbackSummaryApiReviewFeedbackSummaryGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
  searchApiEventSearchGet: vi.fn().mockResolvedValue({
    data: { items: [] },
    error: undefined,
  }),
  createApiRepositoryQuerySessionsPost: vi.fn(),
  effectiveApiRepositoriesRepositoryIdEffectiveConfigurationGet: vi.fn(),
  readApiRepositoriesRepositoryIdLimitsGet: vi.fn(),
  settingApiRepositoriesRepositoryIdPremergeGet: vi.fn(),
  getGateSettingApiRepositoriesRepositoryIdGitlabGateGet: vi.fn(),
  settingApiRepositoriesRepositoryIdGitlabPublicationGet: vi.fn(),
  getProjectApiRepositoriesRepositoryIdAgentSettingsGet: vi.fn(),
  listConnectionChecksApiConnectionChecksGet: vi.fn(),
  createRepositoryApiRepositoriesPost: vi.fn(),
  updateRepositoryApiRepositoriesRepositoryIdPatch: vi.fn(),
  deleteRepositoryApiRepositoriesRepositoryIdDelete: vi.fn(),
  rotateWebhookTokenApiRepositoriesRepositoryIdWebhookTokenRotatePost: vi.fn(),
  saveApiRepositoriesRepositoryIdLimitsPut: vi.fn(),
  saveSettingApiRepositoriesRepositoryIdPremergePut: vi.fn(),
  saveGateSettingApiRepositoriesRepositoryIdGitlabGatePut: vi.fn(),
  saveSettingApiRepositoriesRepositoryIdGitlabPublicationPut: vi.fn(),
  putNotificationPolicyApiRepositoriesRepositoryIdNotificationPolicyPut:
    vi.fn(),
  updateProjectApiRepositoriesRepositoryIdAgentSettingsPut: vi.fn(),
  enqueueConnectionCheckApiConnectionChecksPost: vi.fn(),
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

describe('RepositoriesTable', () => {
  it('渲染已接入仓库列表、全局 Webhook 地址与就绪度', async () => {
    renderWithQuery(<RepositoriesTable />);

    const row = await screen.findByRole('row', { name: /open-code-review/ });
    expect(within(row).getByText('open-code-review')).toBeInTheDocument();
    expect(
      within(row).getByTitle('seakoi/open-code-review'),
    ).toBeInTheDocument();
    expect(
      await within(row).findByRole('button', { name: '已验证' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText('https://ocr.internal/webhooks/gitlab'),
    ).toBeInTheDocument();
  });
});
