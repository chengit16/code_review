export interface FeedbackFilterKey {
  status: string;
  priority: string;
  kind: string;
  module: string;
  targetScope: string;
  repositoryId: string;
  q: string;
  mine: boolean;
  page: number;
  pageSize: number;
}

export const feedbackKeys = {
  all: ['feedback'] as const,
  list: (filter?: FeedbackFilterKey) =>
    filter
      ? (['feedback', 'list', JSON.stringify(filter)] as const)
      : (['feedback', 'list'] as const),
  detail: (issueId: number) => ['feedback', 'detail', String(issueId)] as const,
  targets: () => ['feedback', 'targets'] as const,
  summary: () => ['feedback', 'summary'] as const,
  effectiveness: (days: number) =>
    ['feedback', 'effectiveness', String(days)] as const,
};
