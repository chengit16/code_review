// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SystemSettingsTabs } from '../components/system-settings-tabs';

vi.mock('@/lib/legacy-api-client', () => ({
  listModelProfilesApiModelProfilesGet: vi.fn().mockResolvedValue({
    data: [
      {
        id: 1,
        name: '生产主模型',
        provider: 'openai',
        model: 'gpt-5.4',
        reasoning_effort: 'high',
        is_active: true,
      },
    ],
    error: undefined,
  }),
  listNotificationTargetsApiNotificationTargetsGet: vi.fn().mockResolvedValue({
    data: [{ id: 2, name: '研发群飞书机器人', kind: 'feishu', enabled: true }],
    error: undefined,
  }),
  listReviewRulesApiReviewRulesGet: vi.fn().mockResolvedValue({
    data: [{ id: 3, repository_id: null, content: { strict: true } }],
    error: undefined,
  }),
  activateModelProfileApiModelProfilesProfileIdActivatePost: vi.fn(),
}));

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe('SystemSettingsTabs', () => {
  it('展示模型档案、通知与规则计数及生效模型', async () => {
    renderWithQuery(<SystemSettingsTabs />);

    expect(await screen.findByText('生产主模型')).toBeInTheDocument();
    expect(screen.getByText('当前生效')).toBeInTheDocument();
    expect(screen.getByText('飞书通知（1）')).toBeInTheDocument();
    expect(screen.getByText('评审规则（1）')).toBeInTheDocument();
  });
});
