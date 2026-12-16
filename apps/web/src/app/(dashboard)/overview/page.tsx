import { OverviewDashboard } from '@/features/overview/components/overview-dashboard';

export const dynamic = 'force-dynamic';

export default function OverviewPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">运行概览</h1>
      <OverviewDashboard />
    </main>
  );
}
