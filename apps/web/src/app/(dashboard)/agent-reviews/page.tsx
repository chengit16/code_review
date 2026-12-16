import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import { agentReviewListQuery } from '@/features/agent-review/api/queries';
import { ReviewRunTable } from '@/features/agent-review/components/review-run-table';
import { TriggerReviewForm } from '@/features/agent-review/components/trigger-review-form';
import { createQueryClient } from '@/lib/query/client';

export const dynamic = 'force-dynamic';

export default async function AgentReviewsPage() {
  const queryClient = createQueryClient();
  try {
    await queryClient.prefetchQuery(agentReviewListQuery());
  } catch {
    // 预取失败交由客户端表格展示统一错误态与重试入口。
  }

  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Mastra 异步代码评审</h1>
      <HydrationBoundary state={dehydrate(queryClient)}>
        <ReviewRunTable />
      </HydrationBoundary>
      <TriggerReviewForm />
    </main>
  );
}
