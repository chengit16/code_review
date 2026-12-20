import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { OperationsPanel } from '@/features/operations/components/operations-panel';

export const dynamic = 'force-dynamic';

export default function OperationsPage() {
  return (
    <main className="space-y-6">
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <OperationsPanel />
      </Suspense>
    </main>
  );
}
