import { ReviewFindingsTable } from '@/features/review-findings/components/review-findings-table';

export const dynamic = 'force-dynamic';

export default function FindingsPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Findings 处置</h1>
      <ReviewFindingsTable />
    </main>
  );
}
