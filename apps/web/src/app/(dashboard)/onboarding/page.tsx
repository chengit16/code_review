import Link from 'next/link';
import { Suspense } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { OnboardingChecklist } from '@/features/onboarding/components/onboarding-checklist';

export const dynamic = 'force-dynamic';

export default function OnboardingPage() {
  return (
    <main className="space-y-4">
      <div className="flex min-h-[70px] flex-col items-start justify-between gap-3 border-b border-border pb-5 sm:flex-row">
        <h1 className="text-2xl font-bold tracking-tight">项目接入清单</h1>
        <Button asChild className="h-10" variant="outline">
          <Link href="/repositories">返回项目配置</Link>
        </Button>
      </div>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <OnboardingChecklist />
      </Suspense>
    </main>
  );
}
