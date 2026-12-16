export const overviewKeys = {
  all: ['overview'] as const,
  summary: () => ['overview', 'summary'] as const,
  health: () => ['overview', 'health'] as const,
};
