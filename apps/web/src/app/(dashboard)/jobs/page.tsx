import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { ReviewJobsTable } from '@/features/review-jobs/components/review-jobs-table';

export const dynamic = 'force-dynamic';

export default function JobsPage() {
  return (
    <main className="space-y-6">
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReviewJobsTable />
      </Suspense>
    </main>
  );
}
