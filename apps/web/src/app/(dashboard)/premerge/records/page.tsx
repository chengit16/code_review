import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { PremergeBoard } from '@/features/premerge/components/premerge-board';

export const dynamic = 'force-dynamic';

export default function PremergeRecordsPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">预合入 MR 评审</h1>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <PremergeBoard />
      </Suspense>
    </main>
  );
}
