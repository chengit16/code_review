export const premergeKeys = {
  all: ['legacy', 'premerge'] as const,
  list: () => [...premergeKeys.all, 'list'] as const,
  detail: (reviewId: number) =>
    [...premergeKeys.all, 'detail', reviewId] as const,
};
