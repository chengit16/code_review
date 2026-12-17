import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { ReviewIssuesTable } from '@/features/review-issues/components/review-issues-table';

export const dynamic = 'force-dynamic';

export default function IssuesPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">待跟进问题</h1>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReviewIssuesTable />
      </Suspense>
    </main>
  );
}
