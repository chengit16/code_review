// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RepositoryCreateForm } from '../components/repository-create-form';

vi.mock('@/lib/legacy-api-client', () => ({
  createRepositoryApiRepositoriesPost: vi.fn().mockResolvedValue({
    data: { id: 12 },
    error: undefined,
  }),
  createApiRepositoryQuerySessionsPost: vi.fn(),
  listNotificationTargetsApiNotificationTargetsGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
}));

describe('RepositoryCreateForm', () => {
  it('显示仓库识别字段并等待目标分支核验后保存', () => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <RepositoryCreateForm
          onCancel={vi.fn()}
          onSavingChange={vi.fn()}
          onSuccess={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByLabelText('仓库地址')).toBeInTheDocument();
    expect(screen.getByLabelText('GitLab Token')).toBeInTheDocument();
    expect(screen.getByLabelText('目标分支')).toBeDisabled();
    expect(screen.getByRole('button', { name: '保存仓库' })).toBeDisabled();
  });
});
