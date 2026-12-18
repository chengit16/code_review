// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentCenterTabs } from '../components/agent-center-tabs';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/agent',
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
  readCatalogApiAgentCapabilitiesGet: vi.fn().mockResolvedValue({
    data: {
      default_scheme_id: 1,
      schemes: [
        { id: 1, name: '安全审查基线 v1', published: true, is_default: true },
      ],
      skills: [
        {
          id: 10,
          name: 'sql-guard',
          pattern: '**/*.ts',
          body: '检查 SQL 拼接',
        },
      ],
      services: [],
    },
    error: undefined,
  }),
  getShadowSettingsApiAgentShadowSettingsGet: vi.fn().mockResolvedValue({
    data: { auto_shadow_enabled: true },
    error: undefined,
  }),
  trialsApiAgentCapabilitiesSchemesSchemeIdTrialsGet: vi.fn(),
  getEvolutionDashboardApiAgentEvolutionDashboardGet: vi.fn(),
  getEvolutionRunsApiAgentEvolutionRunsGet: vi.fn(),
  getEvolutionRunDetailApiAgentEvolutionRunsRunIdGet: vi.fn(),
  getEvolutionSamplesApiAgentEvolutionSamplesGet: vi.fn(),
  listRepositoriesApiRepositoriesGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
  listModelProfilesApiModelProfilesGet: vi.fn().mockResolvedValue({
    data: [],
    error: undefined,
  }),
  getCheckApiAgentCapabilitiesChecksCheckIdGet: vi.fn().mockResolvedValue({
    data: null,
    error: undefined,
  }),
  createApiJobsJobIdAgentComparisonsPost: vi.fn(),
  createSchemeApiAgentCapabilitiesSchemesPost: vi.fn(),
  setPublicationApiAgentCapabilitiesSchemesSchemeIdPublicationPut: vi.fn(),
  setDefaultApiAgentCapabilitiesSchemesSchemeIdDefaultPut: vi.fn(),
  previewApiAgentCapabilitiesSchemesSchemeIdPreviewsPost: vi.fn(),
  putShadowSettingsApiAgentShadowSettingsPut: vi.fn(),
  createSkillApiAgentCapabilitiesSkillsPost: vi.fn(),
  createServiceApiAgentCapabilitiesServicesPost: vi.fn(),
  setServiceEnabledApiAgentCapabilitiesServicesServiceIdEnabledPut: vi.fn(),
  checkServiceApiAgentCapabilitiesServicesServiceIdChecksPost: vi.fn(),
  grantApiAgentCapabilitiesServicesServiceIdGrantsPut: vi.fn(),
  revokeApiAgentCapabilitiesServicesServiceIdGrantsRepositoryIdToolDelete:
    vi.fn(),
  postManualEvolutionRunApiAgentEvolutionRunsPost: vi.fn(),
  postRollbackEvolutionRunApiAgentEvolutionRunsRunIdRollbackPost: vi.fn(),
  putEvolutionSampleStatusApiAgentEvolutionSamplesSampleIdStatusPut: vi.fn(),
}));

vi.mock('@/lib/api-client', () => ({
  getAgentReviewMetrics: vi
    .fn()
    .mockResolvedValue({ data: null, error: undefined }),
  listAgentReviews: vi
    .fn()
    .mockResolvedValue({ data: { items: [] }, error: undefined }),
  listAgentSchemes: vi
    .fn()
    .mockResolvedValue({ data: { items: [] }, error: undefined }),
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

describe('AgentCenterTabs', () => {
  it('渲染四标签自建 Agent 融合中心与版本化评审方案', async () => {
    renderWithQuery(<AgentCenterTabs />);

    expect(await screen.findByText('安全审查基线 v1')).toBeInTheDocument();
    expect(screen.getByText('平台默认')).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: '能力库 (Skill / MCP)' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: '追平度与进化' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: 'Mastra v2 引擎' }),
    ).toBeInTheDocument();
  });
});
