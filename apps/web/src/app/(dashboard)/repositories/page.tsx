import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { RepositoriesTable } from '@/features/repositories/components/repositories-table';

export const dynamic = 'force-dynamic';

export default function RepositoriesPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">项目配置</h1>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <RepositoriesTable />
      </Suspense>
    </main>
  );
}
