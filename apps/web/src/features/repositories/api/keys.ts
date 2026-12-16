export const repositoriesKeys = {
  all: ['repositories'] as const,
  list: () => ['repositories', 'list'] as const,
  effective: (id: number) => ['repositories', 'effective', String(id)] as const,
};
