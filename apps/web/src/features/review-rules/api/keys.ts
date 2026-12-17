export const reviewRulesKeys = {
  all: ['review-rules'] as const,
  list: () => ['review-rules', 'list'] as const,
  repositories: () => ['review-rules', 'repositories'] as const,
  revisions: (scope: string) => ['review-rules', 'revisions', scope] as const,
  previews: (repositoryId: number) =>
    ['review-rules', 'previews', String(repositoryId)] as const,
};
