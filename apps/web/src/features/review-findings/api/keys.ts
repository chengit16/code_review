export interface FindingsFilterKey {
  handling: 'all' | 'pending' | 'handled';
  feedback:
    | 'all'
    | 'helpful'
    | 'false_positive'
    | 'ignored'
    | 'fixed'
    | 'unmarked';
  severity: string;
  repositoryId: string;
  commitAuthor: string;
  since?: string;
  until?: string;
  category?: string;
  issueId?: string;
  q: string;
  page: number;
  pageSize: number;
}

export const reviewFindingsKeys = {
  all: ['review-findings'] as const,
  list: (filter: FindingsFilterKey) =>
    [
      'review-findings',
      'list',
      filter.handling,
      filter.feedback,
      filter.severity,
      filter.repositoryId,
      filter.commitAuthor,
      filter.since ?? '',
      filter.until ?? '',
      filter.category ?? '',
      filter.issueId ?? '',
      filter.q,
      String(filter.page),
      String(filter.pageSize),
    ] as const,
  detail: (findingId: string) =>
    ['review-findings', 'detail', findingId] as const,
  repositories: () => ['review-findings', 'repositories'] as const,
};
