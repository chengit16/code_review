import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { FeedbackWorkbench } from '@/features/feedback/components/feedback-workbench';

export const dynamic = 'force-dynamic';

export default function FeedbackPage() {
  return (
    <main>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <FeedbackWorkbench />
      </Suspense>
    </main>
  );
}
