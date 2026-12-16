export const operationsKeys = {
  all: ['legacy', 'operations'] as const,
  summary: () => [...operationsKeys.all, 'summary'] as const,
  alerts: () => [...operationsKeys.all, 'alerts'] as const,
  scheduler: () => [...operationsKeys.all, 'scheduler'] as const,
};
