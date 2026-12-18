import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { OnboardingChecklist } from '@/features/onboarding/components/onboarding-checklist';

export const dynamic = 'force-dynamic';

export default function OnboardingPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">项目接入清单</h1>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <OnboardingChecklist />
      </Suspense>
    </main>
  );
}
