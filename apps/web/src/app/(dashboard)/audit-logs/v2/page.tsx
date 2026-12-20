import { ControlPlaneAuditView } from '@/features/audit-logs/components/control-plane-audit-view';

export default function ControlPlaneAuditPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">v2 控制面审计</h1>
      <ControlPlaneAuditView />
    </main>
  );
}
