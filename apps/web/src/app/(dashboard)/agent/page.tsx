import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { AgentCenterTabs } from '@/features/agent-center/components/agent-center-tabs';

export const dynamic = 'force-dynamic';

export default async function AgentPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  if ((await searchParams).tab === 'mastra') redirect('/agent/mastra');

  return (
    <main>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <AgentCenterTabs />
      </Suspense>
    </main>
  );
}
