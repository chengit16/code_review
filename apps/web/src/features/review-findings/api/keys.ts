export interface FindingsFilterKey {
  handling: 'all' | 'pending' | 'handled';
  severity: string;
  q: string;
  page: number;
}

export const reviewFindingsKeys = {
  all: ['review-findings'] as const,
  list: (filter: FindingsFilterKey) =>
    [
      'review-findings',
      'list',
      filter.handling,
      filter.severity,
      filter.q,
      String(filter.page),
    ] as const,
  detail: (findingId: string) =>
    ['review-findings', 'detail', findingId] as const,
};
