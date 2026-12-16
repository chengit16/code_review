import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import { agentSchemeListQuery } from '@/features/agent-scheme/api/queries';
import { AgentSchemeForm } from '@/features/agent-scheme/components/agent-scheme-form';
import { AgentSchemeList } from '@/features/agent-scheme/components/agent-scheme-list';
import { createQueryClient } from '@/lib/query/client';

export const dynamic = 'force-dynamic';

export default async function AgentSchemesPage() {
  const queryClient = createQueryClient();
  try {
    await queryClient.prefetchQuery(agentSchemeListQuery());
  } catch {
    // 预取失败交由客户端列表展示错误态与重试入口。
  }

  return (
    <main className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">
          Mastra Agent 评审方案
        </h1>
      </div>
      <HydrationBoundary state={dehydrate(queryClient)}>
        <AgentSchemeList />
      </HydrationBoundary>
      <AgentSchemeForm />
    </main>
  );
}
