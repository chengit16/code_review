import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { SystemSettingsTabs } from '@/features/system-settings/components/system-settings-tabs';

export const dynamic = 'force-dynamic';

export default function SettingsPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">系统设置</h1>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <SystemSettingsTabs />
      </Suspense>
    </main>
  );
}
