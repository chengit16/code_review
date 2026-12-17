export const overviewKeys = {
  all: ['legacy', 'overview'] as const,
  summary: () => [...overviewKeys.all, 'summary'] as const,
  health: () => [...overviewKeys.all, 'health'] as const,
  repositories: () => [...overviewKeys.all, 'repositories'] as const,
  effectiveness: (days: number, repositoryId: string) =>
    [...overviewKeys.all, 'effectiveness', days, repositoryId] as const,
};
