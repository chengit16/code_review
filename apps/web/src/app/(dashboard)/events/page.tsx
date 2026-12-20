import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { EventsTable } from '@/features/events/components/events-table';

export const dynamic = 'force-dynamic';

export default function EventsPage() {
  return (
    <main className="space-y-6">
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <EventsTable />
      </Suspense>
    </main>
  );
}
