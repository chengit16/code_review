import { Suspense } from 'react';
import { ReviewWorkbenchNav } from '@/components/layout/review-workbench-nav';
import { Skeleton } from '@/components/ui/skeleton';
import { ReviewIssuesTable } from '@/features/review-issues/components/review-issues-table';

export const dynamic = 'force-dynamic';

export default function IssuesPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">历史问题与修复记录</h1>
      <ReviewWorkbenchNav current="/issues" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReviewIssuesTable />
      </Suspense>
    </main>
  );
}
