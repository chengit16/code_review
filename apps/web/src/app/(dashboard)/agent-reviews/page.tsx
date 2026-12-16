import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import {
  agentReviewListQuery,
  agentReviewMetricsQuery,
} from '@/features/agent-review/api/queries';
import { ReviewMetricsBar } from '@/features/agent-review/components/review-metrics-bar';
import { ReviewRunTable } from '@/features/agent-review/components/review-run-table';
import { TriggerReviewForm } from '@/features/agent-review/components/trigger-review-form';
import { createQueryClient } from '@/lib/query/client';

export const dynamic = 'force-dynamic';

export default async function AgentReviewsPage() {
  const queryClient = createQueryClient();
  try {
    await Promise.all([
      queryClient.prefetchQuery(agentReviewListQuery()),
      queryClient.prefetchQuery(agentReviewMetricsQuery()),
    ]);
  } catch {
    // 预取失败交由客户端组件展示统一错误态与重试入口。
  }

  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Mastra 异步代码评审</h1>
      <HydrationBoundary state={dehydrate(queryClient)}>
        <ReviewMetricsBar />
        <ReviewRunTable />
      </HydrationBoundary>
      <TriggerReviewForm />
    </main>
  );
}
