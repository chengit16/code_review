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
      <h1 className="min-h-[56px] border-b border-border pb-5 text-2xl font-bold tracking-tight">
        自建 Agent
      </h1>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <AgentCenterTabs />
      </Suspense>
    </main>
  );
}
