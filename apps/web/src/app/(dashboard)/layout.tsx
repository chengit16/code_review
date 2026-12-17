import type { ReactNode } from 'react';
import {
  DashboardNav,
  DashboardSubNav,
} from '@/components/layout/dashboard-nav';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-bg text-foreground lg:flex">
      <DashboardNav />
      <div className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-6xl">
          <DashboardSubNav />
          {children}
        </div>
      </div>
    </div>
  );
}
