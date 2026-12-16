export const feedbackKeys = {
  all: ['feedback'] as const,
  list: () => ['feedback', 'list'] as const,
  summary: () => ['feedback', 'summary'] as const,
  effectiveness: (days: number) =>
    ['feedback', 'effectiveness', String(days)] as const,
};
