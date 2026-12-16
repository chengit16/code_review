import { QueryClient } from '@tanstack/react-query';

/** Query 默认策略：控制新鲜度与重试，避免每个 hook 各写一份。 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  });
}
