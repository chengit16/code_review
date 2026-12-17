export const reviewJobsKeys = {
  all: ['legacy', 'jobs'] as const,
  list: () => [...reviewJobsKeys.all, 'list'] as const,
  search: (queryKey: string) =>
    [...reviewJobsKeys.all, 'search', queryKey] as const,
  detail: (jobId: number) => [...reviewJobsKeys.all, 'detail', jobId] as const,
  neighbors: (jobId: number, filterKey: string) =>
    [...reviewJobsKeys.all, 'neighbors', jobId, filterKey] as const,
  comparison: (jobId: number, paramsKey: string) =>
    [...reviewJobsKeys.all, 'comparison', jobId, paramsKey] as const,
  recoveryEligibility: (jobId: number) =>
    [...reviewJobsKeys.all, 'recovery-eligibility', jobId] as const,
  recoveries: (jobId: number) =>
    [...reviewJobsKeys.all, 'recoveries', jobId] as const,
  recoveryDeliveries: (jobId: number) =>
    [...reviewJobsKeys.all, 'recovery-deliveries', jobId] as const,
  repositories: () => [...reviewJobsKeys.all, 'repositories'] as const,
  backfills: () => [...reviewJobsKeys.all, 'backfills'] as const,
};
