// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AgentSchemeForm } from '../components/agent-scheme-form';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe('AgentSchemeForm', () => {
  it('渲染密码框 API Key 输入并在空方案名称提交时触发校验告警', () => {
    renderWithQuery(<AgentSchemeForm />);
    const keyInput = screen.getByLabelText('API Key（加密存储，可选）');
    expect(keyInput).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: '保存方案' }));
    expect(screen.getByRole('alert')).toHaveTextContent('方案名称不能为空');
  });
});
