export const agentCenterKeys = {
  all: ['agent-center'] as const,
  catalog: () => ['agent-center', 'catalog'] as const,
  shadowSettings: () => ['agent-center', 'shadow-settings'] as const,
  modelProfiles: () => ['agent-center', 'model-profiles'] as const,
  capabilityCheck: (checkId: number) =>
    ['agent-center', 'capability-check', String(checkId)] as const,
  schemeTrials: (schemeId: number) =>
    ['agent-center', 'scheme-trials', String(schemeId)] as const,
  evolutionDashboard: (days = 30) =>
    ['agent-center', 'evolution-dashboard', String(days)] as const,
  evolutionRuns: () => ['agent-center', 'evolution-runs'] as const,
  evolutionRunDetail: (runId: number) =>
    ['agent-center', 'evolution-run', String(runId)] as const,
  evolutionSamples: (status: string) =>
    ['agent-center', 'evolution-samples', status] as const,
  repositories: () => ['agent-center', 'repositories'] as const,
  mastraMetrics: () => ['agent-center', 'mastra-metrics'] as const,
  mastraReviews: () => ['agent-center', 'mastra-reviews'] as const,
  mastraSchemes: () => ['agent-center', 'mastra-schemes'] as const,
};
