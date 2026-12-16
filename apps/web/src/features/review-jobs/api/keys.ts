export const reviewJobsKeys = {
  all: ['review-jobs'] as const,
  list: () => ['review-jobs', 'list'] as const,
  detail: (jobId: number) => ['review-jobs', 'detail', String(jobId)] as const,
};
