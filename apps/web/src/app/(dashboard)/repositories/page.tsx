import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { RepositoriesTable } from '@/features/repositories/components/repositories-table';

export const dynamic = 'force-dynamic';

export default function RepositoriesPage() {
  return (
    <main>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <RepositoriesTable />
      </Suspense>
    </main>
  );
}
