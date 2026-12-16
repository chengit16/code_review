export type IssueStatusFilter =
  'all' | 'open' | 'fixed' | 'ignored' | 'false_positive' | 'merged';

export interface IssuesFilterKey {
  status: IssueStatusFilter;
  severity: string;
  page: number;
}

export const reviewIssuesKeys = {
  all: ['review-issues'] as const,
  list: (filter: IssuesFilterKey) =>
    [
      'review-issues',
      'list',
      filter.status,
      filter.severity,
      String(filter.page),
    ] as const,
  detail: (issueId: number) =>
    ['review-issues', 'detail', String(issueId)] as const,
};
