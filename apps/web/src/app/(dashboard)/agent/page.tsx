import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { AgentCenterTabs } from '@/features/agent-center/components/agent-center-tabs';

export const dynamic = 'force-dynamic';

export default function AgentPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">自建 Agent</h1>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <AgentCenterTabs />
      </Suspense>
    </main>
  );
}
