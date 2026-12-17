export const overviewKeys = {
  all: ['legacy', 'overview'] as const,
  summary: () => [...overviewKeys.all, 'summary'] as const,
  health: () => [...overviewKeys.all, 'health'] as const,
  repositories: () => [...overviewKeys.all, 'repositories'] as const,
  models: () => [...overviewKeys.all, 'models'] as const,
  effectiveness: (days: number, repositoryId: string) =>
    [...overviewKeys.all, 'effectiveness', days, repositoryId] as const,
  qualitySamples: (paramsKey: string) =>
    [...overviewKeys.all, 'quality-samples', paramsKey] as const,
  failures: (kind: string, paramsKey: string) =>
    [...overviewKeys.all, 'failures', kind, paramsKey] as const,
};
