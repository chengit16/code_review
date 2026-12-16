import { ReviewJobsTable } from '@/features/review-jobs/components/review-jobs-table';

export const dynamic = 'force-dynamic';

export default function JobsPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">评审任务</h1>
      <ReviewJobsTable />
    </main>
  );
}
