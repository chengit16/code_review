import { PremergeBoard } from '@/features/premerge/components/premerge-board';

export const dynamic = 'force-dynamic';

export default function PremergePage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">预合入评审</h1>
      <PremergeBoard />
    </main>
  );
}
