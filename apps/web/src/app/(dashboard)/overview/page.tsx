import { Suspense } from 'react';
import { OverviewDashboard } from '@/features/overview/components/overview-dashboard';

export const dynamic = 'force-dynamic';

export default function OverviewPage() {
  return (
    <main>
      <Suspense fallback={<p className="text-sm text-muted">加载项目总览…</p>}>
        <OverviewDashboard />
      </Suspense>
    </main>
  );
}
