// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RepositoryCreateForm } from '../components/repository-create-form';

vi.mock('@/lib/legacy-api-client', () => ({
  createRepositoryApiRepositoriesPost: vi.fn().mockResolvedValue({
    data: { id: 12 },
    error: undefined,
  }),
}));

describe('RepositoryCreateForm', () => {
  it('点击新增仓库后展开接入表单字段', () => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <RepositoryCreateForm />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '新增仓库' }));
    expect(screen.getByLabelText('仓库名称')).toBeInTheDocument();
    expect(screen.getByLabelText('GitLab Project ID')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '提交接入' }),
    ).toBeInTheDocument();
  });
});
