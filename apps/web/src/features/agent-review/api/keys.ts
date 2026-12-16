import type { ReviewRunStatus } from '@ocr/shared';

export const agentReviewKeys = {
  all: ['agent-review'] as const,
  list: (status?: ReviewRunStatus) =>
    ['agent-review', 'list', status ?? 'ALL'] as const,
  detail: (id: string) => ['agent-review', 'detail', id] as const,
};
