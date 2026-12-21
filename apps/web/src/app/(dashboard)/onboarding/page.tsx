import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { OnboardingChecklist } from '@/features/onboarding/components/onboarding-checklist';

export const dynamic = 'force-dynamic';

export default function OnboardingPage() {
  return (
    <main>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <OnboardingChecklist />
      </Suspense>
    </main>
  );
}
