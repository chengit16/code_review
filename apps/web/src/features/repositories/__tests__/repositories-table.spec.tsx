// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { RepositoriesTable } from '../components/repositories-table';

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
  effectiveApiRepositoriesRepositoryIdEffectiveConfigurationGet: vi.fn(),
}));

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe('RepositoriesTable', () => {
  it('渲染已接入仓库列表与 Webhook 地址', async () => {
    renderWithQuery(<RepositoriesTable />);

    expect(await screen.findByText('open-code-review')).toBeInTheDocument();
    expect(screen.getByText('seakoi/open-code-review')).toBeInTheDocument();
    expect(screen.getByText('已启用')).toBeInTheDocument();
  });
});
