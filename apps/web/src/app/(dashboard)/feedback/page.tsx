import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { FeedbackWorkbench } from '@/features/feedback/components/feedback-workbench';

export const dynamic = 'force-dynamic';

export default function FeedbackPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">优化反馈</h1>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <FeedbackWorkbench />
      </Suspense>
    </main>
  );
}
