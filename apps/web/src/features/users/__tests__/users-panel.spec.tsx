// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UsersPanel } from '../components/users-panel';

vi.mock('@/lib/legacy-api-client', () => ({
  modeApiAuthModeGet: vi.fn().mockResolvedValue({
    data: { mode: 'local' },
    error: undefined,
  }),
  listUsersApiAuthUsersGet: vi.fn().mockResolvedValue({
    data: [{ id: 1, username: 'admin', role: 'admin', source: 'local' }],
    error: undefined,
  }),
  getLdapSettingsApiAuthLdapGet: vi.fn().mockResolvedValue({
    data: { enabled: false },
    error: undefined,
  }),
  createUserApiAuthUsersPost: vi.fn(),
  deleteUserApiAuthUsersUserIdDelete: vi.fn(),
  postLdapTestApiAuthLdapTestPost: vi.fn(),
}));

describe('UsersPanel', () => {
  it('渲染当前鉴权模式与系统账号列表', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <UsersPanel />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('当前鉴权模式: local')).toBeInTheDocument();
    expect(screen.getByText('admin')).toBeInTheDocument();
    expect(screen.getByText('LDAP 配置')).toBeInTheDocument();
  });
});
