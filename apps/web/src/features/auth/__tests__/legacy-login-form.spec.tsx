// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LegacyLoginForm } from '../components/legacy-login-form';

afterEach(cleanup);

const pushMock = vi.fn();
const refreshMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
}));

const loginMock = vi.fn();
const meMock = vi.fn();

vi.mock('@/lib/legacy-api-client', () => ({
  loginApiAuthLoginPost: (...args: unknown[]) => loginMock(...args),
  logoutApiAuthLogoutPost: vi.fn(),
  meApiAuthMeGet: (...args: unknown[]) => meMock(...args),
}));

describe('LegacyLoginForm', () => {
  beforeEach(() => {
    pushMock.mockReset();
    refreshMock.mockReset();
    loginMock.mockReset();
    meMock.mockResolvedValue({ data: undefined, error: { detail: '未登录' } });
  });

  it('提交存量账号登录成功后跳转运行概览', async () => {
    loginMock.mockResolvedValueOnce({
      data: { token: 'tok', user: { username: 'alice', role: 'admin' } },
      error: undefined,
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <LegacyLoginForm />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText('用户名'), {
      target: { value: 'alice' },
    });
    fireEvent.change(screen.getByLabelText('密码'), {
      target: { value: 'secret-pass' },
    });
    fireEvent.click(screen.getByRole('button', { name: '登录' }));

    await waitFor(() => {
      expect(loginMock).toHaveBeenCalledWith(
        expect.objectContaining({
          body: { username: 'alice', password: 'secret-pass' },
        }),
      );
      expect(pushMock).toHaveBeenCalledWith('/overview');
    });
  });

  it('密码错误时展示存量后端返回的错误信息', async () => {
    loginMock.mockResolvedValueOnce({
      data: undefined,
      error: { detail: '用户名或密码无效' },
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <LegacyLoginForm />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText('用户名'), {
      target: { value: 'alice' },
    });
    fireEvent.change(screen.getByLabelText('密码'), {
      target: { value: 'wrong' },
    });
    fireEvent.click(screen.getByRole('button', { name: '登录' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '用户名或密码无效',
    );
  });
});
