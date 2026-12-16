import type { ReactNode } from 'react';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto min-h-screen max-w-3xl px-6 py-12">{children}</div>
  );
}
