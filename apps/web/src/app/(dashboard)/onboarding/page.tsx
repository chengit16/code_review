import { OnboardingChecklist } from '@/features/onboarding/components/onboarding-checklist';

export const dynamic = 'force-dynamic';

export default function OnboardingPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">接入向导</h1>
      <OnboardingChecklist />
    </main>
  );
}
