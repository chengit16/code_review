import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { JobDetailView } from '@/features/review-jobs/components/job-detail-view';

export const dynamic = 'force-dynamic';

export default async function JobDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    notFound();
  }

  return (
    <main className="space-y-6">
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <JobDetailView jobId={numericId} />
      </Suspense>
    </main>
  );
}
