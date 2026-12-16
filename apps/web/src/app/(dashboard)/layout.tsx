import type { ReactNode } from 'react';
import { DashboardNav } from '@/components/layout/dashboard-nav';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-bg text-foreground">
      <DashboardNav />
      <div className="mx-auto max-w-6xl px-6 py-8">{children}</div>
    </div>
  );
}
