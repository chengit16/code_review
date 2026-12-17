import { ConfigHistoryView } from '@/features/config-history/components/config-history-view';

export const dynamic = 'force-dynamic';

export default function ConfigHistoryPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">配置历史</h1>
      <ConfigHistoryView />
    </main>
  );
}
