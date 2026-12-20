import { Suspense } from 'react';
import { ReviewWorkbenchNav } from '@/components/layout/review-workbench-nav';
import { Skeleton } from '@/components/ui/skeleton';
import { ReviewFindingsTable } from '@/features/review-findings/components/review-findings-table';

export const dynamic = 'force-dynamic';

export default function FindingsPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">评审发现</h1>
      <ReviewWorkbenchNav current="/findings" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReviewFindingsTable />
      </Suspense>
    </main>
  );
}
