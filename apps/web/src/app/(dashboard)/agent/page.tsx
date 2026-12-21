import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { AgentCenterTabs } from '@/features/agent-center/components/agent-center-tabs';

export const dynamic = 'force-dynamic';

export default function AgentPage() {
  return (
    <main>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <AgentCenterTabs />
      </Suspense>
    </main>
  );
}
