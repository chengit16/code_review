// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SystemSettingsTabs } from '../components/system-settings-tabs';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/settings',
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
  listModelProfilesApiModelProfilesGet: vi.fn().mockResolvedValue({
    data: [
      {
        id: 1,
        name: '生产主模型',
        provider: 'openai',
        model: 'gpt-5.4',
        is_active: true,
      },
    ],
    error: undefined,
  }),
  listConnectionChecksApiConnectionChecksGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
  modelUsageApiModelProfileUsageGet: vi.fn().mockResolvedValue({
    data: { '1': 3 },
    error: undefined,
  }),
  listNotificationTargetsApiNotificationTargetsGet: vi.fn().mockResolvedValue({
    data: [{ id: 2, name: '研发群飞书机器人' }],
    error: undefined,
  }),
  readConfigApiFeedbackConfigGet: vi.fn().mockResolvedValue({
    data: { enabled: false },
    error: undefined,
  }),
  modeApiAuthModeGet: vi.fn().mockResolvedValue({
    data: { mode: 'dev' },
    error: undefined,
  }),
  listUsersApiAuthUsersGet: vi.fn().mockResolvedValue({
    data: [{ id: 1, username: 'admin', role: 'admin' }],
    error: undefined,
  }),
  getLdapSettingsApiAuthLdapGet: vi.fn().mockResolvedValue({
    data: { enabled: false },
    error: undefined,
  }),
  createModelProfileApiModelProfilesPost: vi.fn(),
  updateModelProfileApiModelProfilesProfileIdPatch: vi.fn(),
  deleteModelProfileApiModelProfilesProfileIdDelete: vi.fn(),
  activateModelProfileApiModelProfilesProfileIdActivatePost: vi.fn(),
  getModelCatalogApiModelCatalogPost: vi.fn(),
  enqueueConnectionCheckApiConnectionChecksPost: vi.fn(),
  createNotificationTargetApiNotificationTargetsPost: vi.fn(),
  updateNotificationTargetApiNotificationTargetsTargetIdPatch: vi.fn(),
  deleteNotificationTargetApiNotificationTargetsTargetIdDelete: vi.fn(),
  saveConfigApiFeedbackConfigPut: vi.fn(),
  testConfigApiFeedbackConfigTestPost: vi.fn(),
  testLocalConfigApiFeedbackConfigTestLocalPost: vi.fn(),
  changeModeApiAuthModePut: vi.fn(),
  createUserApiAuthUsersPost: vi.fn(),
  updateUserApiAuthUsersUserIdPatch: vi.fn(),
  deleteUserApiAuthUsersUserIdDelete: vi.fn(),
  putLdapSettingsApiAuthLdapPut: vi.fn(),
  postLdapTestApiAuthLdapTestPost: vi.fn(),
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

describe('SystemSettingsTabs', () => {
  it('展示四标签系统设置并渲染默认启用评审模型', async () => {
    renderWithQuery(<SystemSettingsTabs />);

    const modelCards = screen.getByRole('region', { name: '评审模型卡片' });
    expect(
      await within(modelCards).findByRole('heading', { name: '生产主模型' }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('row', { name: /生产主模型/ })).getByText(
        '全局默认',
        { exact: true },
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '飞书通知' })).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: '优化反馈联动' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '访问权限' })).toBeInTheDocument();
  });
});
