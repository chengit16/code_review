// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TriggerReviewForm } from '../components/trigger-review-form';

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

describe('TriggerReviewForm', () => {
  it('缺少仓库路径时阻止提交并展示告警', () => {
    renderWithQuery(<TriggerReviewForm />);
    fireEvent.click(screen.getByRole('button', { name: '提交异步评审' }));
    expect(screen.getByRole('alert')).toHaveTextContent('仓库路径不能为空');
  });
});
