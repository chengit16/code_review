import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { ReviewRulesEditor } from '@/features/review-rules/components/review-rules-editor';

export const dynamic = 'force-dynamic';

export default function ReviewRulesPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">评审规则</h1>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReviewRulesEditor />
      </Suspense>
    </main>
  );
}
