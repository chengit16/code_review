import { EventsTable } from '@/features/events/components/events-table';

export const dynamic = 'force-dynamic';

export default function EventsPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">事件中心</h1>
      <EventsTable />
    </main>
  );
}
