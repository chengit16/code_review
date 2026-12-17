export type IssueStatusFilter =
  'all' | 'open' | 'fixed' | 'ignored' | 'false_positive' | 'merged';

export interface IssuesFilterKey {
  status: IssueStatusFilter;
  severity: string;
  repositoryId: string;
  q: string;
  page: number;
  pageSize: number;
}

export const reviewIssuesKeys = {
  all: ['review-issues'] as const,
  list: (filter: IssuesFilterKey) =>
    [
      'review-issues',
      'list',
      filter.status,
      filter.severity,
      filter.repositoryId,
      filter.q,
      String(filter.page),
      String(filter.pageSize),
    ] as const,
  detail: (issueId: number) =>
    ['review-issues', 'detail', String(issueId)] as const,
  repositories: () => ['review-issues', 'repositories'] as const,
};
