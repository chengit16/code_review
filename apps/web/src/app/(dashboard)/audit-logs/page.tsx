import { AuditLogsView } from '@/features/audit-logs/components/audit-logs-view';

export const dynamic = 'force-dynamic';

export default function AuditLogsPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">操作日志</h1>
      <AuditLogsView />
    </main>
  );
}
